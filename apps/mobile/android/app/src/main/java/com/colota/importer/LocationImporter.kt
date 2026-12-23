/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

package com.Colota.importer

import android.content.ContentResolver
import android.location.Location
import android.net.Uri
import android.util.JsonReader
import android.util.JsonToken
import com.Colota.data.DatabaseHelper
import com.Colota.sync.ApiFormat
import com.Colota.sync.PayloadBuilder
import com.Colota.util.AppLogger
import java.io.ByteArrayInputStream
import java.io.InputStream
import java.io.SequenceInputStream
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.math.roundToLong

object LocationImporter {

    private const val TAG = "LocationImporter"
    private const val SNIFF_BYTES = 4096
    private val ZIP_MAGIC = byteArrayOf(0x50, 0x4B, 0x03, 0x04)
    private const val ZIP_NAME_OFFSET = 30

    // 6dp ~ 10cm. Tight enough to catch round-tripped exports, loose enough that
    // genuinely distinct nearby fixes don't collide.
    private const val DEDUP_PRECISION = 1_000_000L

    fun preview(
        contentResolver: ContentResolver,
        uri: Uri,
        db: DatabaseHelper,
        staging: ImportStaging,
        cancelled: AtomicBoolean,
        nowSec: Long = System.currentTimeMillis() / 1000,
    ): PreviewResult {
        val parseStart = System.currentTimeMillis()
        var parsed = 0
        var invalid = 0
        var truncated = false
        val format = openStream(contentResolver, uri).use { stream ->
            val (sniffBytes, sniffString) = readSniff(stream)
            val detected = archiveFormat(sniffBytes) ?: detectFormat(sniffString)
                ?: throw UnsupportedFormatException("Could not detect file format")
            val combined = SequenceInputStream(ByteArrayInputStream(sniffBytes), stream)
            parsed = staging.fill { out ->
                invalid = when (detected) {
                    ImportFormat.GEOJSON -> GeoJsonParser.read(combined, cancelled, nowSec, out)
                    ImportFormat.GOOGLE_TIMELINE_LEGACY,
                    ImportFormat.GOOGLE_TIMELINE_NEW -> GoogleTimelineParser.read(combined, cancelled, nowSec, out)
                    ImportFormat.GPX -> GpxParser.read(combined, cancelled, nowSec, out).also { truncated = it.truncated }.invalid
                    ImportFormat.KML -> KmlParser.read(combined, cancelled, nowSec, out).also { truncated = it.truncated }.invalid
                    ImportFormat.CSV -> CsvParser.read(combined, cancelled, nowSec, out)
                    ImportFormat.DAWARICH -> DawarichArchiveParser.read(combined, cancelled, nowSec, out)
                    ImportFormat.GEOPULSE -> GeoPulseArchiveParser.read(combined, cancelled, nowSec, out)
                }
            }
            detected
        }
        val parseMs = System.currentTimeMillis() - parseStart
        val rate = if (parseMs > 0) parsed * 1000L / parseMs else parsed.toLong()
        AppLogger.i(TAG, "Parsed $parsed rows ($invalid invalid, truncated=$truncated) in ${parseMs}ms (~$rate rows/s) format=$format")

        if (cancelled.get()) throw InterruptedException("Import cancelled")
        val range = staging.range()
            ?: return PreviewResult(
                format = format,
                totalParsed = 0,
                invalid = invalid,
                duplicates = 0,
                dateRangeStartSec = null,
                dateRangeEndSec = null,
                newRows = 0,
                truncated = truncated,
            )

        val dedupStart = System.currentTimeMillis()
        staging.remove { drop ->
            db.forEachLocationKeyInRange(range.first, range.last) { ts, lat, lon ->
                if (cancelled.get()) throw InterruptedException("Import cancelled")
                drop(dedupKey(ts, lat, lon))
            }
        }
        val newRows = staging.count()
        val duplicates = parsed - newRows
        val dedupMs = System.currentTimeMillis() - dedupStart
        AppLogger.i(TAG, "Dedup: $newRows new, $duplicates duplicates in ${dedupMs}ms")

        return PreviewResult(
            format = format,
            totalParsed = parsed,
            invalid = invalid,
            duplicates = duplicates,
            dateRangeStartSec = range.first,
            dateRangeEndSec = range.last,
            newRows = newRows,
            truncated = truncated,
        )
    }

    fun commit(db: DatabaseHelper, rows: List<ImportRow>, options: CommitOptions = CommitOptions()): Int {
        if (rows.isEmpty()) return 0
        if (!options.asQueued) {
            return db.bulkInsertImportedLocations(rows, payloads = null)
        }
        require(options.endpoint.isNotBlank()) {
            "asQueued requires a non-blank endpoint"
        }
        require(!options.isOfflineMode) {
            "asQueued is not permitted while the app is in offline mode"
        }
        val payloads = rows.map { row -> buildPayloadForRow(row, options).toString() }
        return db.bulkInsertImportedLocations(rows, payloads = payloads)
    }

    private fun buildPayloadForRow(row: ImportRow, options: CommitOptions): org.json.JSONObject {
        // Setters also flip the has* flags PayloadBuilder gates optional fields on.
        val location = Location("import").apply {
            latitude = row.latitude
            longitude = row.longitude
            accuracy = (row.accuracy ?: 0).toFloat()
            if (row.altitude != null) altitude = row.altitude.toDouble()
            if (row.speed != null) speed = row.speed.toFloat()
            if (row.bearing != null) bearing = row.bearing.toFloat()
            time = row.timestamp * 1000L
        }
        return PayloadBuilder.buildLocationPayload(
            location = location,
            timestamp = row.timestamp,
            batteryLevel = row.battery ?: 0,
            batteryStatus = row.batteryStatus ?: 0,
            fieldMap = options.fieldMap,
            customFields = options.customFields,
            apiFormat = options.apiFormat,
        )
    }

    // GeoPulse writes metadata.json first; Dawarich names its entries in alphabetical order, starting elsewhere.
    internal fun archiveFormat(sniff: ByteArray): ImportFormat? {
        if (sniff.size < ZIP_NAME_OFFSET || !ZIP_MAGIC.indices.all { sniff[it] == ZIP_MAGIC[it] }) return null
        val nameLength = (sniff[26].toInt() and 0xFF) or ((sniff[27].toInt() and 0xFF) shl 8)
        val end = minOf(ZIP_NAME_OFFSET + nameLength, sniff.size)
        val firstEntry = String(sniff, ZIP_NAME_OFFSET, end - ZIP_NAME_OFFSET, Charsets.UTF_8)
        return if (firstEntry == "metadata.json") ImportFormat.GEOPULSE else ImportFormat.DAWARICH
    }

    internal fun detectFormat(sniff: String): ImportFormat? {
        val text = sniff.removePrefix("\uFEFF")
        val firstChar = text.firstOrNull { !it.isWhitespace() } ?: return null
        return when (firstChar) {
            '<' -> detectXmlFormat(text)
            '{' -> detectJsonFormat(text)
            else -> detectCsvFormat(text)
        }
    }

    private fun detectXmlFormat(sniff: String): ImportFormat? {
        val lower = sniff.lowercase()
        // No legitimate GPX/KML in the wild ships a DOCTYPE; refuse to dodge billion-laughs.
        if ("<!doctype" in lower) {
            throw UnsupportedFormatException("XML files with DOCTYPE declarations are not supported")
        }
        val afterDecl = lower.substringAfter("?>", lower)
        return when {
            Regex("<gpx[\\s>]").containsMatchIn(afterDecl) -> ImportFormat.GPX
            Regex("<kml[\\s>]").containsMatchIn(afterDecl) -> ImportFormat.KML
            else -> null
        }
    }

    // Inspect top-level JSON keys, not substrings - a foreign GeoJSON with a property
    // named "locations" would otherwise misdetect as Google Timeline.
    private fun detectJsonFormat(sniff: String): ImportFormat? {
        val keys = HashSet<String>()
        try {
            JsonReader(sniff.reader()).use { reader ->
                reader.isLenient = true
                if (reader.peek() != JsonToken.BEGIN_OBJECT) return null
                reader.beginObject()
                while (reader.hasNext()) {
                    keys.add(reader.nextName())
                    try {
                        reader.skipValue()
                    } catch (_: Exception) {
                        // Sniff is truncated mid-document; the keys collected so far are enough.
                        break
                    }
                }
            }
        } catch (_: Exception) {
        }

        return when {
            "locations" in keys -> ImportFormat.GOOGLE_TIMELINE_LEGACY
            "semanticSegments" in keys || "rawSignals" in keys -> ImportFormat.GOOGLE_TIMELINE_NEW
            "features" in keys && "type" in keys -> ImportFormat.GEOJSON
            else -> null
        }
    }

    private fun detectCsvFormat(sniff: String): ImportFormat? {
        val firstLine = sniff.lineSequence().firstOrNull { it.isNotBlank() } ?: return null
        if (!firstLine.contains(',')) return null
        return if (CsvParser.parseHeader(firstLine).usable) ImportFormat.CSV else null
    }

    private fun openStream(contentResolver: ContentResolver, uri: Uri): InputStream =
        contentResolver.openInputStream(uri)
            ?: throw IllegalStateException("Could not open input stream for $uri")

    // Leaves `stream` positioned just past the sniffed bytes so the caller can prepend them.
    private fun readSniff(stream: InputStream): Pair<ByteArray, String> {
        val buf = ByteArray(SNIFF_BYTES)
        var total = 0
        while (total < buf.size) {
            val n = stream.read(buf, total, buf.size - total)
            if (n <= 0) break
            total += n
        }
        val trimmed = if (total == buf.size) buf else buf.copyOf(total)
        return trimmed to String(trimmed, Charsets.UTF_8)
    }

    internal fun dedupKey(ts: Long, lat: Double, lon: Double): DedupKey =
        DedupKey(ts, (lat * DEDUP_PRECISION).roundToLong(), (lon * DEDUP_PRECISION).roundToLong())
}

internal data class DedupKey(val ts: Long, val latE6: Long, val lonE6: Long)

data class PreviewResult(
    val format: ImportFormat,
    val totalParsed: Int,
    val invalid: Int,
    val duplicates: Int,
    val dateRangeStartSec: Long?,
    val dateRangeEndSec: Long?,
    val newRows: Int,
    val truncated: Boolean,
)

data class CommitOptions(
    val asQueued: Boolean = false,
    val endpoint: String = "",
    val isOfflineMode: Boolean = false,
    val fieldMap: Map<String, String> = emptyMap(),
    val customFields: Map<String, String> = emptyMap(),
    val apiFormat: ApiFormat = ApiFormat.FIELD_MAPPED,
)
