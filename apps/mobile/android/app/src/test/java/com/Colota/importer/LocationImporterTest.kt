/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

package com.Colota.importer

import androidx.test.core.app.ApplicationProvider
import com.Colota.data.DatabaseHelper
import com.Colota.util.AppLogger
import io.mockk.Runs
import io.mockk.every
import io.mockk.just
import io.mockk.mockkObject
import io.mockk.unmockkObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import java.util.TimeZone
import java.util.concurrent.atomic.AtomicBoolean

@RunWith(RobolectricTestRunner::class)
class LocationImporterTest {

    private lateinit var db: DatabaseHelper
    private lateinit var staging: ImportStaging

    @Before
    fun setUp() {
        resetDbSingleton()
        mockkObject(AppLogger)
        every { AppLogger.d(any(), any()) } just Runs
        every { AppLogger.i(any(), any()) } just Runs
        every { AppLogger.w(any(), any()) } just Runs
        every { AppLogger.e(any(), any(), any()) } just Runs

        db = DatabaseHelper.getInstance(ApplicationProvider.getApplicationContext())
        staging = ImportStaging.create(ApplicationProvider.getApplicationContext<android.content.Context>().cacheDir)
    }

    @After
    fun tearDown() {
        staging.close()
        db.close()
        resetDbSingleton()
        unmockkObject(AppLogger)
    }

    private fun resetDbSingleton() {
        val field = DatabaseHelper::class.java.getDeclaredField("INSTANCE")
        field.isAccessible = true
        field.set(null, null)
    }

    @Test
    fun `detectFormat identifies Colota GeoJSON by FeatureCollection sniff`() {
        val sniff = """{"type":"FeatureCollection","features":[]}"""
        assertEquals(ImportFormat.GEOJSON, LocationImporter.detectFormat(sniff))
    }

    @Test
    fun `detectFormat identifies legacy Takeout by latitudeE7 sniff`() {
        // Records.json may be huge; sniffing the leading bytes must be enough.
        val sniff = """{"locations":[{"latitudeE7":525000000,"longitudeE7":134000000,"timestampMs":"1700000000000"}"""
        assertEquals(ImportFormat.GOOGLE_TIMELINE_LEGACY, LocationImporter.detectFormat(sniff))
    }

    @Test
    fun `detectFormat identifies new on-device timeline by semanticSegments`() {
        val sniff = """{"semanticSegments":[{"startTime":"2024-01-01T00:00:00Z"}]}"""
        assertEquals(ImportFormat.GOOGLE_TIMELINE_NEW, LocationImporter.detectFormat(sniff))
    }

    @Test
    fun `detectFormat identifies new on-device timeline by rawSignals`() {
        val sniff = """{"rawSignals":[{"position":{"LatLng":"52.5°,13.4°"}}]}"""
        assertEquals(ImportFormat.GOOGLE_TIMELINE_NEW, LocationImporter.detectFormat(sniff))
    }

    @Test
    fun `detectFormat returns null for unrecognised content`() {
        assertNull(LocationImporter.detectFormat("this is just text"))
    }

    @Test
    fun `Google Timeline precedence over generic GeoJSON`() {
        val sniff = """{"type":"something","features":[],"locations":[{"latitudeE7":1,"timestampMs":"1"}]}"""
        assertEquals(ImportFormat.GOOGLE_TIMELINE_LEGACY, LocationImporter.detectFormat(sniff))
    }

    @Test
    fun `detectFormat rejects XML files with DOCTYPE declarations`() {
        val gpxWithDoctype = """
            <?xml version="1.0"?>
            <!DOCTYPE gpx [
              <!ENTITY lol "lol">
              <!ENTITY lol2 "&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;">
            ]>
            <gpx version="1.1"></gpx>
        """.trimIndent()
        try {
            LocationImporter.detectFormat(gpxWithDoctype)
            throw AssertionError("expected UnsupportedFormatException for DOCTYPE")
        } catch (e: UnsupportedFormatException) {
            assertTrue(e.message!!.contains("DOCTYPE"))
        }
    }

    @Test
    fun `detectFormat identifies GPX by root element`() {
        val sniff = """<?xml version="1.0"?><gpx version="1.1" xmlns="http://www.topografix.com/GPX/1/1">"""
        assertEquals(ImportFormat.GPX, LocationImporter.detectFormat(sniff))
    }

    @Test
    fun `detectFormat identifies KML by root element`() {
        val sniff = """<?xml version="1.0"?><kml xmlns="http://www.opengis.net/kml/2.2">"""
        assertEquals(ImportFormat.KML, LocationImporter.detectFormat(sniff))
    }

    @Test
    fun `detectFormat identifies CSV by header with lat lon and time columns`() {
        val sniff = "id,timestamp,iso_time,latitude,longitude,accuracy\n0,1704110400,2024-01-01T12:00:00Z,52.5,13.4,5"
        assertEquals(ImportFormat.CSV, LocationImporter.detectFormat(sniff))
    }

    @Test
    fun `detectFormat takes tst or isotst as the time column, which a recorder export has in place of time`() {
        assertEquals(ImportFormat.CSV, LocationImporter.detectFormat("acc,lat,lon,tst\n12,52.5,13.4,1704110400"))
        assertEquals(ImportFormat.CSV, LocationImporter.detectFormat("lat,lon,isotst\n52.5,13.4,2024-01-01T12:00:00Z"))
        assertNull(LocationImporter.detectFormat("lat,lon,latest\n52.5,13.4,x"))
    }

    @Test
    fun `detectFormat takes every header the CSV parser reads, quoted or after a byte order mark`() {
        assertEquals(ImportFormat.CSV, LocationImporter.detectFormat("ts,lat,lng\n1704110400,52.5,13.4"))
        assertEquals(ImportFormat.CSV, LocationImporter.detectFormat("\"lat\",\"lon\",\"tst\"\n52.5,13.4,1704110400"))
        assertEquals(ImportFormat.CSV, LocationImporter.detectFormat("\uFEFFlatitude,longitude,time\n52.5,13.4,x"))
        assertEquals(ImportFormat.GPX, LocationImporter.detectFormat("\uFEFF<?xml version=\"1.0\"?><gpx version=\"1.1\">"))
    }

    @Test
    fun `detectFormat takes QGIS's CSV export, whose coordinates are X and Y`() {
        assertEquals(ImportFormat.CSV, LocationImporter.detectFormat("X,Y,time\n11.5,48.1,2023/11/14 22:13:20+00"))
        assertNull(LocationImporter.detectFormat("time,x,y\n2023-11-14T22:13:20Z,0.1,9.8"))
    }

    @Test
    fun `detectFormat rejects CSV without recognisable header columns`() {
        val sniff = "id,name,description\n0,foo,bar"
        assertNull(LocationImporter.detectFormat(sniff))
    }

    @Test
    fun `dedupKey rounds to 6 decimals so identical samples collide`() {
        val a = LocationImporter.dedupKey(1000L, 52.5000001, 13.4000001)
        val b = LocationImporter.dedupKey(1000L, 52.500000, 13.400000)
        assertEquals(a, b)
    }

    @Test
    fun `dedupKey separates samples with different timestamps`() {
        val a = LocationImporter.dedupKey(1000L, 52.5, 13.4)
        val b = LocationImporter.dedupKey(1001L, 52.5, 13.4)
        assertTrue(a != b)
    }

    @Test
    fun `imported points without a zone of their own get the phone's time zone`() {
        val phoneZone = TimeZone.getDefault()
        try {
            TimeZone.setDefault(TimeZone.getTimeZone("Asia/Kathmandu"))
            db.bulkInsertImportedLocations(listOf(ImportRow(1_700_000_000L, 52.5, 13.4, null, null, null, null, null)))
        } finally {
            TimeZone.setDefault(phoneZone)
        }

        db.readableDatabase.rawQuery("SELECT time_zone FROM ${DatabaseHelper.TABLE_LOCATIONS}", null).use { c ->
            assertTrue(c.moveToFirst())
            assertEquals("Asia/Kathmandu", c.getString(0))
        }
    }

    @Test
    fun `an imported point's own zone wins over the phone's`() {
        val phoneZone = TimeZone.getDefault()
        try {
            TimeZone.setDefault(TimeZone.getTimeZone("Asia/Kathmandu"))
            db.bulkInsertImportedLocations(listOf(ImportRow(1_700_000_000L, 52.5, 13.4, null, null, null, null, null, zone = "Etc/GMT-1")))
        } finally {
            TimeZone.setDefault(phoneZone)
        }

        db.readableDatabase.rawQuery("SELECT time_zone FROM ${DatabaseHelper.TABLE_LOCATIONS}", null).use { c ->
            assertTrue(c.moveToFirst())
            assertEquals("Etc/GMT-1", c.getString(0))
        }
    }

    @Test
    fun `commit writes rows with sent equals one so they do not re-upload`() {
        val rows = listOf(
            ImportRow(1_700_000_000L, 52.5, 13.4, 5, 30, 2, null, 80),
        )
        val inserted = db.bulkInsertImportedLocations(rows)
        assertEquals(1, inserted)

        db.readableDatabase.rawQuery(
            "SELECT sent, latitude, longitude, timestamp, accuracy FROM ${DatabaseHelper.TABLE_LOCATIONS}",
            null,
        ).use { c ->
            assertTrue(c.moveToFirst())
            assertEquals(1, c.getInt(0))
            assertEquals(52.5, c.getDouble(1), 1e-9)
            assertEquals(13.4, c.getDouble(2), 1e-9)
            assertEquals(1_700_000_000L, c.getLong(3))
            assertEquals(5, c.getInt(4))
        }
    }

    @Test
    fun `bulk insert commits the full batch in one transaction`() {
        val rows = (0 until 100).map { i ->
            ImportRow(
                timestamp = 1_700_000_000L + i,
                latitude = 52.5 + i * 0.001,
                longitude = 13.4 + i * 0.001,
                accuracy = 5,
                altitude = null,
                speed = null,
                bearing = null,
                battery = null,
            )
        }
        val inserted = db.bulkInsertImportedLocations(rows)
        assertEquals(100, inserted)
        assertEquals(100, db.getStats().total)
    }

    @Test
    fun `forEachLocationKeyInRange streams only rows in the timestamp window`() {
        db.bulkInsertImportedLocations(listOf(
            ImportRow(1_000L, 1.0, 1.0, null, null, null, null, null),
            ImportRow(2_000L, 2.0, 2.0, null, null, null, null, null),
            ImportRow(3_000L, 3.0, 3.0, null, null, null, null, null),
        ))

        val seen = mutableListOf<Long>()
        db.forEachLocationKeyInRange(1_500L, 2_500L) { ts, _, _ -> seen.add(ts) }
        assertEquals(listOf(2_000L), seen)
    }

    @Test
    fun `forEachLocationKeyInRange hands every row over once when a page ends inside a second`() {
        // Three rows a second and pages of four: page ends fall on each row of a second.
        val rows = (0 until 13).map { i -> ImportRow(1_000L + i / 3, 52.5, 13.0 + i * 0.001, null, null, null, null, null) }
        db.bulkInsertImportedLocations(rows)

        val seen = mutableListOf<Pair<Long, Double>>()
        db.forEachLocationKeyInRange(1_000L, 3_000L, rowsPerQuery = 4) { ts, _, lon -> seen.add(ts to lon) }

        assertEquals(rows.map { it.timestamp to it.longitude }, seen)
    }

    @Test
    fun `dedup analysis skips rows already present in DB across same date range`() {
        db.bulkInsertImportedLocations(listOf(
            ImportRow(1_700_000_000L, 52.5, 13.4, null, null, null, null, null),
        ))

        val incomingKey = LocationImporter.dedupKey(1_700_000_000L, 52.5, 13.4)
        val existing = HashSet<DedupKey>()
        db.forEachLocationKeyInRange(1_700_000_000L, 1_700_000_000L) { ts, lat, lon ->
            existing.add(LocationImporter.dedupKey(ts, lat, lon))
        }
        assertTrue("seeded row must be in existing set", existing.contains(incomingKey))
    }

    @Test
    fun `commit returns inserted count and stats reflect new rows`() {
        val rows = listOf(
            ImportRow(1_700_000_001L, 52.5, 13.4, 5, null, null, null, null),
            ImportRow(1_700_000_002L, 52.6, 13.5, 5, null, null, null, null),
        )
        val inserted = LocationImporter.commit(db, rows)
        assertEquals(2, inserted)
        val stats = db.getStats()
        assertEquals(2, stats.total)
        // Imported rows are sent=1 so they are not counted as queued.
        assertEquals(2, stats.sent)
        assertEquals(0, stats.queued)
    }

    @Test
    fun `empty commit is a no-op`() {
        assertEquals(0, LocationImporter.commit(db, emptyList()))
        assertEquals(0, db.getStats().total)
    }

    @Test
    fun `commit with asQueued=true writes sent=0 plus paired queue rows in one transaction`() {
        val rows = listOf(
            ImportRow(1_700_000_001L, 52.5, 13.4, 5, 30, 2, null, 80),
            ImportRow(1_700_000_002L, 52.6, 13.5, 7, null, null, null, null),
        )
        val options = com.Colota.importer.CommitOptions(
            asQueued = true,
            endpoint = "https://my-backend.example.com/locations",
            isOfflineMode = false,
            fieldMap = mapOf("lat" to "lat", "lon" to "lon", "acc" to "acc", "tst" to "tst", "batt" to "batt", "bs" to "bs"),
            customFields = emptyMap(),
            apiFormat = com.Colota.sync.ApiFormat.FIELD_MAPPED,
        )

        val inserted = LocationImporter.commit(db, rows, options)

        assertEquals(2, inserted)
        val stats = db.getStats()
        assertEquals(2, stats.total)
        assertEquals(0, stats.sent)
        assertEquals(2, stats.queued)

        db.readableDatabase.rawQuery(
            "SELECT payload FROM ${DatabaseHelper.TABLE_QUEUE} ORDER BY id ASC", null,
        ).use { c ->
            assertTrue(c.moveToFirst())
            val payload = org.json.JSONObject(c.getString(0))
            assertEquals(52.5, payload.getDouble("lat"), 1e-9)
            assertEquals(13.4, payload.getDouble("lon"), 1e-9)
            assertEquals(1_700_000_001L, payload.getLong("tst"))
        }
    }

    @Test
    fun `commit with asQueued=true rejects when endpoint is blank`() {
        // Fail loud rather than silently downgrade to sent=1, which would mask the misconfig.
        val rows = listOf(ImportRow(1_700_000_001L, 52.5, 13.4, 5, null, null, null, null))
        try {
            LocationImporter.commit(
                db,
                rows,
                com.Colota.importer.CommitOptions(asQueued = true, endpoint = ""),
            )
            throw AssertionError("expected IllegalArgumentException for blank endpoint")
        } catch (_: IllegalArgumentException) {
            // expected
        }
        assertEquals("no rows should have been written", 0, db.getStats().total)
    }

    @Test
    fun `commit with asQueued=true rejects when offline mode is on`() {
        val rows = listOf(ImportRow(1_700_000_001L, 52.5, 13.4, 5, null, null, null, null))
        try {
            LocationImporter.commit(
                db,
                rows,
                com.Colota.importer.CommitOptions(
                    asQueued = true,
                    endpoint = "https://my-backend.example.com",
                    isOfflineMode = true,
                ),
            )
            throw AssertionError("expected IllegalArgumentException for offline mode")
        } catch (_: IllegalArgumentException) {
            // expected
        }
        assertEquals("no rows should have been written", 0, db.getStats().total)
    }

    @Test
    fun `preview folds a file's own duplicates`() {
        val geojson = """
            {
              "type": "FeatureCollection",
              "features": [
                { "type": "Feature", "geometry": { "type": "Point", "coordinates": [13.4, 52.5] },
                  "properties": { "time": "2024-01-01T12:00:00.000Z" } },
                { "type": "Feature", "geometry": { "type": "Point", "coordinates": [13.4, 52.5] },
                  "properties": { "time": "2024-01-01T12:00:00.000Z" } }
              ]
            }
        """.trimIndent()

        val uri = writeFixture("dup.geojson", geojson)
        val resolver = ApplicationProvider.getApplicationContext<android.content.Context>().contentResolver

        val preview = LocationImporter.preview(
            contentResolver = resolver,
            uri = uri,
            db = db,
            staging = staging,
            cancelled = AtomicBoolean(false),
            nowSec = 1_750_000_000L,
        )

        assertEquals(2, preview.totalParsed)
        assertEquals(1, preview.duplicates)
        assertEquals(1, preview.newRows)
    }

    @Test
    fun `file-internal duplicate that also matches a DB row is fully deduplicated`() {
        db.bulkInsertImportedLocations(listOf(
            ImportRow(1_704_110_400L, 52.5, 13.4, null, null, null, null, null),
        ))

        val geojson = """
            {
              "type": "FeatureCollection",
              "features": [
                { "type": "Feature", "geometry": { "type": "Point", "coordinates": [13.4, 52.5] },
                  "properties": { "time": "2024-01-01T12:00:00.000Z" } },
                { "type": "Feature", "geometry": { "type": "Point", "coordinates": [13.4, 52.5] },
                  "properties": { "time": "2024-01-01T12:00:00.000Z" } }
              ]
            }
        """.trimIndent()

        val uri = writeFixture("dup-in-file-and-db.geojson", geojson)
        val resolver = ApplicationProvider.getApplicationContext<android.content.Context>().contentResolver

        val preview = LocationImporter.preview(
            contentResolver = resolver,
            uri = uri,
            db = db,
            staging = staging,
            cancelled = AtomicBoolean(false),
            nowSec = 1_750_000_000L,
        )

        assertEquals(2, preview.totalParsed)
        assertEquals(2, preview.duplicates)
        assertEquals(0, preview.newRows)
    }

    @Test
    fun `preview dedups an unsorted file against the database`() {
        db.bulkInsertImportedLocations(listOf(
            ImportRow(1_704_110_500L, 52.51, 13.41, null, null, null, null, null),
        ))

        val geojson = """
            {
              "type": "FeatureCollection",
              "features": [
                { "type": "Feature", "geometry": { "type": "Point", "coordinates": [13.41, 52.51] },
                  "properties": { "time": "2024-01-01T12:01:40.000Z" } },
                { "type": "Feature", "geometry": { "type": "Point", "coordinates": [13.40, 52.50] },
                  "properties": { "time": "2024-01-01T12:00:00.000Z" } }
              ]
            }
        """.trimIndent()

        val uri = writeFixture("unsorted.geojson", geojson)
        val resolver = ApplicationProvider.getApplicationContext<android.content.Context>().contentResolver

        val preview = LocationImporter.preview(
            contentResolver = resolver,
            uri = uri,
            db = db,
            staging = staging,
            cancelled = AtomicBoolean(false),
            nowSec = 1_750_000_000L,
        )

        // Second feature (12:01:40) collides with the seeded DB row; first feature is new.
        assertEquals(2, preview.totalParsed)
        assertEquals(1, preview.duplicates)
        assertEquals(1, preview.newRows)
        // The surviving row is the 12:00:00 one.
        assertEquals(listOf(1_704_110_400L), stagedRows().map { it.timestamp })
    }

    @Test
    fun `bulkInsertImportedLocations rejects mismatched payloads length`() {
        // Length mismatch is a caller bug; failing the require keeps the DB clean.
        val rows = listOf(
            ImportRow(1L, 1.0, 1.0, null, null, null, null, null),
            ImportRow(2L, 2.0, 2.0, null, null, null, null, null),
        )
        try {
            db.bulkInsertImportedLocations(rows, payloads = listOf("only one payload"))
            throw AssertionError("expected IllegalArgumentException for length mismatch")
        } catch (_: IllegalArgumentException) {
            // expected
        }
        assertEquals(0, db.getStats().total)
    }

    @Test
    fun `preview parses Colota GeoJSON, dedups against DB, returns staged rows`() {
        // Seed one existing point that will collide with the second feature in the import.
        db.bulkInsertImportedLocations(listOf(
            ImportRow(1_704_110_500L, 52.51, 13.41, null, null, null, null, null),
        ))

        val geojson = """
            {
              "type": "FeatureCollection",
              "features": [
                {
                  "type": "Feature",
                  "geometry": { "type": "Point", "coordinates": [13.40, 52.50] },
                  "properties": { "time": "2024-01-01T12:00:00.000Z" }
                },
                {
                  "type": "Feature",
                  "geometry": { "type": "Point", "coordinates": [13.41, 52.51] },
                  "properties": { "time": "2024-01-01T12:01:40.000Z" }
                }
              ]
            }
        """.trimIndent()

        val uri = writeFixture("colota-export.geojson", geojson)
        val resolver = ApplicationProvider.getApplicationContext<android.content.Context>().contentResolver

        val preview = LocationImporter.preview(
            contentResolver = resolver,
            uri = uri,
            db = db,
            staging = staging,
            cancelled = AtomicBoolean(false),
            nowSec = 1_750_000_000L,
        )

        assertEquals(ImportFormat.GEOJSON, preview.format)
        assertEquals(2, preview.totalParsed)
        assertEquals(0, preview.invalid)
        assertEquals(1, preview.duplicates)
        assertEquals(1, preview.newRows)
        assertNotNull(preview.dateRangeStartSec)
        assertEquals(1_704_110_400L, preview.dateRangeStartSec)
        assertEquals(1_704_110_500L, preview.dateRangeEndSec)
    }

    @Test
    fun `preview parses a GPX larger than the sniff buffer without corrupting the stream`() {
        // Files past the 4KB sniff buffer used to get the sniffed prefix spliced back into
        // the document; smaller fixtures hid it because the parser stops at the first root close.
        val pointCount = 200
        val gpx = buildString {
            append("<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n")
            append("<gpx version=\"1.1\" xmlns=\"http://www.topografix.com/GPX/1/1\">\n")
            append("<trk><trkseg>\n")
            for (i in 0 until pointCount) {
                val lat = 52.5 + i * 0.0001
                val lon = 13.4 + i * 0.0001
                val iso = java.time.Instant.ofEpochSecond(1_704_110_400L + i).toString()
                append("<trkpt lat=\"$lat\" lon=\"$lon\"><ele>30</ele><time>$iso</time></trkpt>\n")
            }
            append("</trkseg></trk>\n</gpx>\n")
        }
        assertTrue(
            "fixture must exceed the sniff buffer to exercise the splice",
            gpx.toByteArray(Charsets.UTF_8).size > 4096,
        )

        val uri = writeFixture("large.gpx", gpx)
        val resolver = ApplicationProvider.getApplicationContext<android.content.Context>().contentResolver

        val preview = LocationImporter.preview(
            contentResolver = resolver,
            uri = uri,
            db = db,
            staging = staging,
            cancelled = AtomicBoolean(false),
            nowSec = 1_750_000_000L,
        )

        assertEquals(ImportFormat.GPX, preview.format)
        assertEquals(pointCount, preview.totalParsed)
        assertEquals(0, preview.invalid)
        assertEquals(pointCount, preview.newRows)
    }

    @Test
    fun `preview reads a Dawarich archive past the sniff buffer and dedups it against the database`() {
        val lines = (0 until 200).joinToString("\n") { dawarichPoint(1_704_110_400L + it, lon = 13.4 + it * 0.0001) }
        // A user's own files ride along in the export; random text keeps this one large once compressed.
        val random = java.util.Random(1)
        val file = String(CharArray(8_000) { 'a' + random.nextInt(26) })
        val archive = zipArchive(
            "files/export.json" to file,
            "manifest.json" to DAWARICH_MANIFEST,
            "points/2024/2024-01.jsonl" to lines,
        )
        assertTrue("fixture must exceed the sniff buffer", archive.size > 4096)
        db.bulkInsertImportedLocations(listOf(ImportRow(1_704_110_400L, 52.5, 13.4, null, null, null, null, null)))
        val zip = java.io.File(ApplicationProvider.getApplicationContext<android.content.Context>().cacheDir, "export.zip")
        zip.writeBytes(archive)

        val preview = LocationImporter.preview(
            contentResolver = ApplicationProvider.getApplicationContext<android.content.Context>().contentResolver,
            uri = android.net.Uri.fromFile(zip),
            db = db,
            staging = staging,
            cancelled = AtomicBoolean(false),
            nowSec = 1_750_000_000L,
        )

        assertEquals(ImportFormat.DAWARICH, preview.format)
        assertEquals(200, preview.totalParsed)
        assertEquals(1, preview.duplicates)
        assertEquals(199, preview.newRows)
    }

    @Test
    fun `a ZIP that opens with metadata json is GeoPulse's export and any other ZIP is Dawarich's`() {
        val geoPulse = zipArchive("metadata.json" to GEOPULSE_METADATA, "favorites.json" to "{}")
        val dawarich = zipArchive("areas.jsonl" to "", "manifest.json" to DAWARICH_MANIFEST, "metadata.json" to "{}")

        assertEquals(ImportFormat.GEOPULSE, LocationImporter.archiveFormat(geoPulse))
        assertEquals(ImportFormat.DAWARICH, LocationImporter.archiveFormat(dawarich))
        assertNull(LocationImporter.archiveFormat("""{"type":"FeatureCollection","features":[]}""".toByteArray()))
    }

    @Test
    fun `preview reads a GeoPulse export and names its format`() {
        val data = geoPulseGpsData(geoPulsePoint("2024-01-01T12:00:00Z"), geoPulsePoint("2024-01-01T12:01:00Z"))
        val archive = zipArchive("metadata.json" to GEOPULSE_METADATA, "raw-gps-data.json" to data)
        val zip = java.io.File(ApplicationProvider.getApplicationContext<android.content.Context>().cacheDir, "geopulse.zip")
        zip.writeBytes(archive)

        val preview = LocationImporter.preview(
            contentResolver = ApplicationProvider.getApplicationContext<android.content.Context>().contentResolver,
            uri = android.net.Uri.fromFile(zip),
            db = db,
            staging = staging,
            cancelled = AtomicBoolean(false),
            nowSec = 1_750_000_000L,
        )

        assertEquals(ImportFormat.GEOPULSE, preview.format)
        assertEquals(2, preview.newRows)
    }

    @Test
    fun `a file larger than a page dedups against the database and commits every new row once`() {
        val count = ImportStaging.PAGE_ROWS * 2 + 1
        val rows = (0 until count).map { i ->
            ImportRow(1_700_000_000L + i, 52.5, 13.4 + i * 0.0001, null, null, null, null, null)
        }
        val seeded = rows.filterIndexed { i, _ -> i % 2 == 0 }
        db.bulkInsertImportedLocations(seeded)
        val csv = buildString {
            append("latitude,longitude,timestamp\n")
            rows.forEach { append("${it.latitude},${it.longitude},${it.timestamp}\n") }
        }
        val resolver = ApplicationProvider.getApplicationContext<android.content.Context>().contentResolver

        val preview = LocationImporter.preview(
            contentResolver = resolver,
            uri = writeFixture("pages.csv", csv),
            db = db,
            staging = staging,
            cancelled = AtomicBoolean(false),
            nowSec = 1_750_000_000L,
        )
        var inserted = 0
        staging.forEachPage { inserted += LocationImporter.commit(db, it) }

        assertEquals(count, preview.totalParsed)
        assertEquals(seeded.size, preview.duplicates)
        assertEquals(count - seeded.size, preview.newRows)
        assertEquals(count - seeded.size, inserted)
        assertEquals("every point once, the seeded ones not again", count, db.getStats().total)
    }

    private fun stagedRows(): List<ImportRow> = buildList { staging.forEachPage { addAll(it) } }

    private fun writeFixture(name: String, content: String): android.net.Uri {
        val ctx = ApplicationProvider.getApplicationContext<android.content.Context>()
        val file = java.io.File(ctx.cacheDir, name)
        file.writeText(content, Charsets.UTF_8)
        return android.net.Uri.fromFile(file)
    }
}
