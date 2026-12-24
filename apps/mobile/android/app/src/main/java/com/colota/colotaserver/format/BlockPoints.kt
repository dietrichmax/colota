/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

package com.Colota.colotaserver.format

import com.Colota.colotaserver.blocks.DayBlocks
import com.Colota.data.DatabaseHelper.Companion.BOUNDARY_ACTION_MERGE
import com.Colota.data.DatabaseHelper.Companion.BOUNDARY_ACTION_SPLIT
import java.io.ByteArrayOutputStream
import java.nio.ByteBuffer
import java.nio.charset.CharacterCodingException
import java.util.zip.DataFormatException
import java.util.zip.Deflater
import java.util.zip.Inflater

/** A trip edit at the boundary before a point: the seconds back to the point before it and the action. */
data class TripEdit(val gap: Int, val action: Int) {
    init {
        require(gap >= 1 && action in BOUNDARY_ACTION_MERGE..BOUNDARY_ACTION_SPLIT) { "Not a trip edit" }
    }
}

/**
 * One point as a block stores it. Every number is already in the unit of its column; [UNKNOWN] marks a missing one.
 * [edit] is the trip edit at the boundary before it.
 */
data class BlockPoint(
    val time: Int,
    val lat: Int,
    val lon: Int,
    val accuracy: Int,
    val altitude: Int,
    val speed: Int,
    val bearing: Int,
    val battery: Int,
    val batteryStatus: Int,
    val zone: String,
    val note: String?,
    val upload: Int,
    val edit: TripEdit? = null
) {
    companion object {
        const val UNKNOWN = Int.MIN_VALUE
    }
}

/**
 * The points inside a block: varint columns, deflated and padded to a power of two. Reading throws
 * [IllegalArgumentException] for anything that is not in this form, so a hostile block can't exhaust the heap.
 */
object BlockPoints {

    private const val COLUMNS = 12
    private const val SMALLEST = 128
    private const val MAX_PLAINTEXT = 1024 * 1024
    // The browser stops at the same size. A day of one point a second encodes to about 5 MiB at worst.
    private const val MAX_ENCODED = 8 * 1024 * 1024

    /** [extra] are a summary's columns after `upload`, one value per point. */
    fun encode(points: List<BlockPoint>, extra: List<IntArray> = emptyList()): ByteArray {
        require(extra.all { it.size == points.size }) { "A column per point" }
        val zones = points.map { it.zone }.distinct()
        val notes = points.mapNotNull { it.note }.distinct()
        val out = ByteArrayOutputStream()
        fun varint(value: Int) {
            var v = value
            while ((v and 0x7F.inv()) != 0) {
                out.write((v and 0x7F) or 0x80)
                v = v ushr 7
            }
            out.write(v)
        }
        fun strings(list: List<String>) {
            varint(list.size)
            for (text in list) {
                val bytes = text.toByteArray()
                varint(bytes.size)
                out.write(bytes)
            }
        }
        varint(points.size)
        strings(zones)
        strings(notes)
        for (column in columnsOf(points, zones, notes) + extra.map { it.toList() }) {
            var previous = 0
            for (value in column) {
                val delta = value - previous
                varint((delta shl 1) xor (delta shr 31))
                previous = value
            }
        }
        val edits = points.withIndex().filter { it.value.edit != null }
        if (edits.isNotEmpty()) {
            varint(edits.size)
            var previous = 0
            for ((index, point) in edits) {
                val edit = point.edit!!
                varint(index - previous)
                varint(edit.gap)
                varint(edit.action)
                previous = index
            }
        }
        return out.toByteArray()
    }

    fun decode(encoded: ByteArray): List<BlockPoint> = decodeColumns(encoded, 0).first

    /** The points and the [extra] columns after `upload` that a summary carries. */
    fun decodeColumns(encoded: ByteArray, extra: Int): Pair<List<BlockPoint>, List<IntArray>> {
        var at = 0
        val remaining = { encoded.size - at }
        fun varint(): Int {
            var value = 0
            for (shift in 0..28 step 7) {
                require(at < encoded.size) { "Points cut off" }
                val byte = encoded[at++].toInt() and 0xFF
                value = value or ((byte and 0x7F) shl shift)
                if (byte < 0x80 && (shift < 28 || byte <= 0x0F)) return value
            }
            throw IllegalArgumentException("Varint too long")
        }
        val utf8 = Charsets.UTF_8.newDecoder()
        fun strings(): List<String> {
            val count = varint()
            require(count in 0..remaining()) { "Impossible list size $count" }
            return List(count) {
                val size = varint()
                require(size in 0..remaining()) { "Impossible text size $size" }
                val text = try {
                    utf8.decode(ByteBuffer.wrap(encoded, at, size)).toString()
                } catch (e: CharacterCodingException) {
                    throw IllegalArgumentException("Text that isn't UTF-8")
                }
                text.also { at += size }
            }
        }
        val count = varint()
        val zones = strings()
        val notes = strings()
        require(count in 0..remaining() / (COLUMNS + extra)) { "Impossible point count $count" }
        val columns = Array(COLUMNS + extra) {
            var previous = 0
            IntArray(count) {
                val zigzag = varint()
                previous += (zigzag ushr 1) xor -(zigzag and 1)
                previous
            }
        }
        val edits = HashMap<Int, TripEdit>()
        // A block sealed without trip edits ends here.
        if (at < encoded.size) {
            val total = varint()
            require(total in 0..remaining() / 3) { "Impossible edit count $total" }
            var index = 0
            repeat(total) { i ->
                val step = varint()
                val edit = TripEdit(gap = varint(), action = varint())
                require(step in (if (i == 0) 0 else 1)..count - 1 - index) { "A trip edit names no point" }
                index += step
                edits[index] = edit
            }
        }
        require(at == encoded.size) { "Bytes after the trip edits" }
        val points = List(count) { i ->
            val c = columns.map { it[i] }
            require(c[0] in 0 until DayBlocks.SECONDS_PER_DAY && c[9] in zones.indices && c[10] in 0..notes.size) {
                "A point outside its day, or zone or note out of range"
            }
            BlockPoint(
                time = c[0], lat = c[1], lon = c[2], accuracy = c[3], altitude = c[4], speed = c[5], bearing = c[6],
                battery = c[7], batteryStatus = c[8], zone = zones[c[9]], note = if (c[10] == 0) null else notes[c[10] - 1],
                upload = c[11], edit = edits[i]
            )
        }
        return points to columns.drop(COLUMNS)
    }

    /** The deflated points with their length in front, padded with zeros to a power of two. */
    fun pack(encoded: ByteArray): ByteArray {
        require(encoded.size <= MAX_ENCODED) { "Too many points for one block" }
        val deflater = Deflater(Deflater.DEFAULT_COMPRESSION, true)
        val compressed = ByteArrayOutputStream()
        try {
            deflater.setInput(encoded)
            deflater.finish()
            val buffer = ByteArray(8192)
            while (!deflater.finished()) compressed.write(buffer, 0, deflater.deflate(buffer))
        } finally {
            deflater.end()
        }
        var size = SMALLEST
        while (size < compressed.size() + 4) size *= 2
        require(size <= MAX_PLAINTEXT) { "Too many points for one block" }
        return ByteBuffer.allocate(size).putInt(compressed.size()).put(compressed.toByteArray()).array()
    }

    fun unpack(plaintext: ByteArray): ByteArray {
        val total = plaintext.size
        require(total in SMALLEST..MAX_PLAINTEXT && (total and (total - 1)) == 0) { "Not a padded size: $total" }
        val size = ByteBuffer.wrap(plaintext).int
        require(size in 0..total - 4) { "Compressed length past the end" }
        require((4 + size until total).all { plaintext[it] == 0.toByte() }) { "Padding is not zero" }
        val inflater = Inflater(true)
        val out = ByteArrayOutputStream()
        try {
            inflater.setInput(plaintext, 4, size)
            val buffer = ByteArray(8192)
            while (!inflater.finished()) {
                val read = try {
                    inflater.inflate(buffer)
                } catch (e: DataFormatException) {
                    throw IllegalArgumentException("Not a deflate stream", e)
                }
                require(read > 0 || inflater.finished()) { "Deflate stream cut off" }
                out.write(buffer, 0, read)
                require(out.size() <= MAX_ENCODED) { "Points too large" }
            }
            require(inflater.remaining == 0) { "Bytes after the deflate stream" }
        } finally {
            inflater.end()
        }
        return out.toByteArray()
    }

    private fun columnsOf(points: List<BlockPoint>, zones: List<String>, notes: List<String>): List<List<Int>> = listOf(
        points.map { it.time },
        points.map { it.lat },
        points.map { it.lon },
        points.map { it.accuracy },
        points.map { it.altitude },
        points.map { it.speed },
        points.map { it.bearing },
        points.map { it.battery },
        points.map { it.batteryStatus },
        points.map { zones.indexOf(it.zone) },
        points.map { if (it.note == null) 0 else notes.indexOf(it.note) + 1 },
        points.map { it.upload }
    )
}
