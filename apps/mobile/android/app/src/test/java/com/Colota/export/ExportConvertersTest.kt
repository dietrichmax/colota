package com.Colota.export

import org.junit.Assert.*
import org.junit.Rule
import org.json.JSONObject
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File
import java.io.StringWriter

class ExportConvertersTest {

    @get:Rule
    val tempFolder = TemporaryFolder()

    // Doubles for REAL columns / Long for INTEGER columns, mirroring real DB cursor types
    // so the tests exercise the JS-style number formatting (whole doubles drop ".0").
    private val sampleRows: List<Map<String, Any?>> = listOf(
        mapOf("latitude" to 52.52, "longitude" to 13.405, "accuracy" to 10.0, "altitude" to 34.0, "speed" to 1.2, "bearing" to 180.0, "battery" to 85L, "battery_status" to 2L, "timestamp" to 1700000000L),
        mapOf("latitude" to 48.8566, "longitude" to 2.3522, "accuracy" to 15.0, "altitude" to 40.0, "speed" to 0.5, "bearing" to 90.0, "battery" to 72L, "battery_status" to 1L, "timestamp" to 1700003600L)
    )

    // --- exportToFile ---

    @Test
    fun `exportToFile rethrows a later page read failure and removes the partial file`() {
        val outputFile = tempFolder.newFile("export.geojson")

        assertThrows(IllegalStateException::class.java) {
            ExportConverters.exportToFile("geojson", outputFile, pageSize = 1) { _, offset ->
                if (offset == 0) sampleRows.take(1) else throw IllegalStateException("disk I/O error")
            }
        }
        assertFalse(outputFile.exists())
    }

    // --- extensionFor ---

    @Test
    fun `extensionFor returns correct extensions`() {
        assertEquals(".csv", ExportConverters.extensionFor("csv"))
        assertEquals(".geojson", ExportConverters.extensionFor("geojson"))
        assertEquals(".gpx", ExportConverters.extensionFor("gpx"))
        assertEquals(".kml", ExportConverters.extensionFor("kml"))
        assertEquals(".txt", ExportConverters.extensionFor("unknown"))
    }

    // --- mimeTypeFor ---

    @Test
    fun `mimeTypeFor returns correct mime types`() {
        assertEquals("text/csv", ExportConverters.mimeTypeFor("csv"))
        assertEquals("application/geo+json", ExportConverters.mimeTypeFor("geojson"))
        assertEquals("application/gpx+xml", ExportConverters.mimeTypeFor("gpx"))
        assertEquals("application/vnd.google-earth.kml+xml", ExportConverters.mimeTypeFor("kml"))
        assertEquals("text/plain", ExportConverters.mimeTypeFor("unknown"))
    }

    // --- convert (delegates to streaming API) ---

    @Test
    fun `convert dispatches to correct format`() {
        val csv = ExportConverters.convert("csv", sampleRows)
        assertTrue(csv.startsWith("id,timestamp,"))

        val geojson = ExportConverters.convert("geojson", sampleRows)
        assertTrue(geojson.contains("FeatureCollection"))

        val gpx = ExportConverters.convert("gpx", sampleRows)
        assertTrue(gpx.contains("<gpx"))

        val kml = ExportConverters.convert("kml", sampleRows)
        assertTrue(kml.contains("<kml"))
    }

    @Test(expected = IllegalArgumentException::class)
    fun `convert throws for unknown format`() {
        ExportConverters.convert("xml", sampleRows)
    }

    // --- CSV ---

    @Test
    fun `convert CSV contains header row`() {
        val csv = ExportConverters.convert("csv", sampleRows)
        val lines = csv.lines()
        assertEquals("id,timestamp,iso_time,latitude,longitude,accuracy,altitude,speed,bearing,battery,battery_status,note", lines[0])
    }

    @Test
    fun `convert CSV contains correct data rows`() {
        val csv = ExportConverters.convert("csv", sampleRows)
        val lines = csv.lines().filter { it.isNotBlank() }
        assertEquals(3, lines.size) // header + 2 data rows
        assertTrue(lines[1].startsWith("0,1700000000,"))
        assertTrue(lines[1].contains("52.52"))
        assertTrue(lines[1].contains("13.405"))
    }

    @Test
    fun `convert CSV handles empty input`() {
        val csv = ExportConverters.convert("csv", emptyList())
        val lines = csv.lines().filter { it.isNotBlank() }
        assertEquals(1, lines.size) // header only
    }

    // --- GeoJSON ---

    /**
     * RFC 7946 conformance, checked by parsing rather than by matching strings. The old writer's
     * defect was invisible to a `contains` assertion, because the file it produced was legal JSON
     * and legal GeoJSON: it broke no rule here, it just put 2.5 million points in one feature. So
     * this validates the grammar and the sibling tests validate the shape a reader needs.
     */
    private fun assertRfc7946(json: String, expectedFeatures: Int) {
        val root = JSONObject(json)
        // Section 3.3: a FeatureCollection has type and a features array.
        assertEquals("FeatureCollection", root.getString("type"))
        val features = root.getJSONArray("features")
        assertEquals(expectedFeatures, features.length())
        for (i in 0 until features.length()) {
            val feature = features.getJSONObject(i)
            // Section 3.2: type, a geometry member and a properties member.
            assertEquals("Feature", feature.getString("type"))
            assertTrue("feature $i has no properties member", feature.has("properties"))
            feature.getJSONObject("properties")
            val geometry = feature.getJSONObject("geometry")
            assertEquals("Point", geometry.getString("type"))
            // Section 3.1.1: a position is an array of at least two numbers, longitude first.
            val position = geometry.getJSONArray("coordinates")
            assertTrue("position needs two or more numbers", position.length() >= 2)
            val lon = position.getDouble(0)
            val lat = position.getDouble(1)
            // Section 4: the CRS is WGS 84, so these are the valid ranges. Swapping the pair puts a
            // German longitude of 11 where a latitude belongs, which stays inside both ranges and is
            // why the order is asserted against known fixture values elsewhere too.
            assertTrue("longitude $lon out of range", lon >= -180.0 && lon <= 180.0)
            assertTrue("latitude $lat out of range", lat >= -90.0 && lat <= 90.0)
            assertFalse("a position must not carry NaN", lon.isNaN() || lat.isNaN())
        }
    }

    // Proves the validator bites. The shape Colota wrote until 1.16.0 is legal GeoJSON, so the
    // rejection comes from the Point assertion, not from the grammar. The importer still reads it.
    @Test
    fun `the RFC check rejects the columnar MultiPoint Colota wrote until 1_16_0`() {
        val legacy = """
            {"type":"FeatureCollection","features":[{"type":"Feature",
             "geometry":{"type":"MultiPoint","coordinates":[[13.4,52.5],[13.41,52.51]]},
             "properties":{"accuracy":[10,15],"time":["2023-11-14T22:13:20.000Z","2023-11-14T22:14:20.000Z"]}}]}
        """.trimIndent()
        // It parses as JSON and satisfies RFC 7946 on its own terms, which is exactly why a
        // string-matching test never caught it.
        JSONObject(legacy)
        val failure = runCatching { assertRfc7946(legacy, 2) }.exceptionOrNull()
        assertTrue("the validator must reject a single columnar feature", failure is AssertionError)
    }

    @Test
    fun `convert GeoJSON conforms to RFC 7946`() {
        assertRfc7946(ExportConverters.convert("geojson", sampleRows), sampleRows.size)
    }

    @Test
    fun `convertTrips GeoJSON conforms to RFC 7946`() {
        assertRfc7946(TripConverters.convertTrips("geojson", tripFixture), 4)
    }

    @Test
    fun `an empty GeoJSON export is still a valid FeatureCollection`() {
        assertRfc7946(streamToString("geojson", emptyList()), 0)
    }

    @Test
    fun `a streamed GeoJSON export conforms to RFC 7946 across chunk boundaries`() {
        val streamed = streamToString("geojson", emptyList(), chunks = listOf(listOf(sampleRows[0]), listOf(sampleRows[1])))
        assertRfc7946(streamed, 2)
    }

    // A row with only a position and a time still has to produce a valid feature.
    @Test
    fun `a sparse row still conforms to RFC 7946`() {
        val sparse = listOf(mapOf<String, Any?>("latitude" to 52.0, "longitude" to 13.0, "timestamp" to 1700000000L))
        assertRfc7946(ExportConverters.convert("geojson", sparse), 1)
    }

    /**
     * The contract a GIS reads, not the shape this writer happens to produce. Attributes belong to
     * features, so one feature for the whole export gives QGIS a single unqueryable row, and past
     * `OGR_GEOJSON_MAX_OBJ_SIZE` (200 MB by default) GDAL refuses the file outright.
     */
    @Test
    fun `convert GeoJSON produces one Point feature per location`() {
        val json = ExportConverters.convert("geojson", sampleRows)
        assertTrue(json.contains("\"type\": \"FeatureCollection\""))
        assertEquals(sampleRows.size, Regex("\"type\": \"Feature\"").findAll(json).count())
        assertEquals(sampleRows.size, Regex("\"type\": \"Point\"").findAll(json).count())
        assertFalse(json.contains("MultiPoint"))
    }

    @Test
    fun `convert GeoJSON writes properties as scalars, so a reader gets typed columns`() {
        val json = ExportConverters.convert("geojson", sampleRows)
        assertTrue(json.contains("\"accuracy\": 10"))
        assertTrue(json.contains("\"accuracy\": 15"))
        assertTrue(json.contains("\"speed\": 1.2"))
        // A parallel array is what made every attribute an opaque JSON string in GDAL.
        assertFalse(json.contains("\"accuracy\": ["))
        assertFalse(json.contains("\"time\": ["))
    }

    // Omitted, not null: a reader gets no field rather than an empty one, and the column that is
    // empty for most rows costs nothing.
    @Test
    fun `convert GeoJSON omits a property the row does not carry`() {
        val json = ExportConverters.convert("geojson", sampleRows)
        assertFalse(json.contains("\"note\": null"))
        assertFalse(json.contains("null"))
    }

    @Test
    fun `convert GeoJSON contains coordinates in lon-lat order`() {
        val json = ExportConverters.convert("geojson", sampleRows)
        assertTrue(json.contains("[13.405, 52.52]"))
        assertTrue(json.contains("[2.3522, 48.8566]"))
    }

    @Test
    fun `convert GeoJSON writes one point as one feature, not a collection of one`() {
        val json = ExportConverters.convert("geojson", listOf(sampleRows[0]))
        assertEquals(1, Regex("\"type\": \"Point\"").findAll(json).count())
        assertTrue(json.contains("\"accuracy\": 10"))
    }

    // --- GPX ---

    @Test
    fun `convert GPX contains XML header and gpx root`() {
        val gpx = ExportConverters.convert("gpx", sampleRows)
        assertTrue(gpx.startsWith("<?xml version=\"1.0\""))
        assertTrue(gpx.contains("<gpx version=\"1.1\""))
    }

    @Test
    fun `convert GPX contains track points with coordinates`() {
        val gpx = ExportConverters.convert("gpx", sampleRows)
        assertTrue(gpx.contains("<trkpt lat=\"52.520000\" lon=\"13.405000\">"))
        assertTrue(gpx.contains("<trkpt lat=\"48.856600\" lon=\"2.352200\">"))
    }

    @Test
    fun `convert GPX contains elevation and time`() {
        val gpx = ExportConverters.convert("gpx", sampleRows)
        assertTrue(gpx.contains("<ele>34</ele>"))
        assertTrue(gpx.contains("<time>"))
    }

    // --- KML ---

    @Test
    fun `convert KML contains XML header and kml root`() {
        val kml = ExportConverters.convert("kml", sampleRows)
        assertTrue(kml.startsWith("<?xml version=\"1.0\""))
        assertTrue(kml.contains("<kml xmlns="))
    }

    @Test
    fun `convert KML contains LineString coordinates`() {
        val kml = ExportConverters.convert("kml", sampleRows)
        assertTrue(kml.contains("<LineString>"))
        assertTrue(kml.contains("13.405,52.52,34"))
        assertTrue(kml.contains("2.3522,48.8566,40"))
    }

    @Test
    fun `convert KML contains individual placemarks`() {
        val kml = ExportConverters.convert("kml", sampleRows)
        val placemarkCount = Regex("<Placemark>").findAll(kml).count()
        assertEquals(3, placemarkCount) // 1 track + 2 point placemarks
    }

    // --- Note annotation (#257) ---

    // A note with every char that needs escaping in some format (comma, quotes, angle brackets,
    // ampersand, newline), so a dropped-escaping regression fails here instead of corrupting exports.
    private val noteRows = listOf(
        mapOf(
            "latitude" to 52.52, "longitude" to 13.405, "timestamp" to 1700000000L,
            "note" to "deer, \"big\" <antlers> & a\nnewline"
        ),
        mapOf("latitude" to 48.8566, "longitude" to 2.3522, "timestamp" to 1700003600L)
    )

    @Test
    fun `CSV quotes a note containing commas quotes and newlines`() {
        val csv = ExportConverters.convert("csv", noteRows)
        assertTrue(csv.contains("\"deer, \"\"big\"\" <antlers> & a\nnewline\""))
    }

    @Test
    fun `GeoJSON JSON-escapes the note and omits it when absent`() {
        val json = ExportConverters.convert("geojson", noteRows)
        assertTrue(json.contains("\\\"big\\\""))
        // One feature carries a note, the other has no note member at all.
        assertEquals(1, Regex("\"note\":").findAll(json).count())
    }

    @Test
    fun `GPX writes an XML-escaped note in extensions, empty when absent`() {
        val gpx = ExportConverters.convert("gpx", noteRows)
        assertTrue(gpx.contains("<note>deer, &quot;big&quot; &lt;antlers&gt; &amp; a\nnewline</note>"))
        assertTrue(gpx.contains("<note></note>")) // empty for the point without a note
        assertEquals(2, Regex("<note>").findAll(gpx).count()) // one per point, like the other extensions
    }

    @Test
    fun `KML writes an escaped note Data entry, empty when absent`() {
        val kml = ExportConverters.convert("kml", noteRows)
        assertTrue(kml.contains("&lt;antlers&gt;"))
        // note Data sits in the existing per-point ExtendedData, like battery_status
        assertEquals(2, Regex("<Data name=\"note\">").findAll(kml).count())
    }

    // --- JSON escaping ---

    @Test
    fun `convert GeoJSON escapes quotes in string values`() {
        val rows = listOf(mapOf<String, Any?>(
            "latitude" to 52.0, "longitude" to 13.0, "timestamp" to 1700000000L,
            "accuracy" to "test\"quoted\"value"
        ))
        val json = ExportConverters.convert("geojson", rows)
        assertTrue(json.contains("test\\\"quoted\\\"value"))
    }

    @Test
    fun `convert GeoJSON escapes backslashes`() {
        val rows = listOf(mapOf<String, Any?>(
            "latitude" to 52.0, "longitude" to 13.0, "timestamp" to 1700000000L,
            "accuracy" to "path\\to\\file"
        ))
        val json = ExportConverters.convert("geojson", rows)
        assertTrue(json.contains("path\\\\to\\\\file"))
    }

    @Test
    fun `convert GeoJSON escapes newlines and control characters`() {
        val rows = listOf(mapOf<String, Any?>(
            "latitude" to 52.0, "longitude" to 13.0, "timestamp" to 1700000000L,
            "accuracy" to "line1\nline2\ttab"
        ))
        val json = ExportConverters.convert("geojson", rows)
        assertTrue(json.contains("line1\\nline2\\ttab"))
    }

    // --- Number formatting (jsNum parity) ---

    @Test
    fun `whole doubles strip trailing dot-zero and fractional values round-trip`() {
        // Whole doubles must strip ".0" exactly (deterministic). Fractional values only need to
        // round-trip; byte-identity with JS for arbitrary doubles is best-effort (Double.toString,
        // not separately verified on ART).
        val csv = ExportConverters.convert("csv", listOf(mapOf<String, Any?>(
            "latitude" to 48.137154123, "longitude" to 11.5761249, "timestamp" to 1700000000L,
            "accuracy" to 5.0, "altitude" to 100.0, "speed" to 12.0, "bearing" to 359.9,
            "battery" to 80L, "battery_status" to 2L
        )))
        val cols = csv.lines()[1].split(",")
        // id,timestamp,iso_time,latitude,longitude,accuracy,altitude,speed,bearing,battery,battery_status
        assertEquals("5", cols[5])    // accuracy 5.0  -> no ".0"
        assertEquals("100", cols[6])  // altitude 100.0 -> no ".0"
        assertEquals("12", cols[7])   // speed 12.0    -> no ".0"
        assertEquals(48.137154123, cols[3].toDouble(), 0.0)  // messy lat round-trips
        assertEquals(11.5761249, cols[4].toDouble(), 0.0)    // messy lon round-trips
        assertEquals(359.9, cols[8].toDouble(), 0.0)         // fractional bearing round-trips
    }

    // --- Null handling ---

    @Test
    fun `convert handles missing fields gracefully`() {
        val sparse = listOf(mapOf<String, Any?>("latitude" to 52.0, "longitude" to 13.0, "timestamp" to 1700000000L))

        // Should not throw
        for (format in listOf("csv", "geojson", "gpx", "kml")) {
            ExportConverters.convert(format, sparse)
        }
    }

    /** An auto-export can start while a manual export runs. */
    @Test
    fun `two KML exports at the same time keep their own coordinates`() {
        fun row(lat: Double) = listOf(mapOf<String, Any?>("latitude" to lat, "longitude" to 13.0, "timestamp" to 1700000000L))
        val first = File(tempFolder.root, "first.kml")
        val second = File(tempFolder.root, "second.kml")

        ExportConverters.exportToFile("kml", first) { _, offset ->
            when (offset) {
                0 -> row(52.0)
                ExportConverters.PAGE_SIZE -> {
                    ExportConverters.exportToFile("kml", second) { _, inner -> if (inner == 0) row(48.0) else emptyList() }
                    emptyList()
                }
                else -> emptyList()
            }
        }

        fun line(file: File) = file.readText().substringAfter("<LineString>").substringBefore("</LineString>")
        assertTrue(line(first), line(first).contains("13,52,0"))
        assertFalse(line(first), line(first).contains("13,48,0"))
        assertTrue(line(second), line(second).contains("13,48,0"))
        assertEquals("no temp file stays", setOf(first, second), tempFolder.root.listFiles()!!.toSet())
    }

    // --- Streaming interface ---

    private fun streamToString(format: String, rows: List<Map<String, Any?>>, chunks: List<List<Map<String, Any?>>>? = null): String {
        val writer = StringWriter()
        val sink = ExportConverters.newSideChannel(format, tempFolder.root)
        sink.use {
            ExportConverters.writeHeader(writer, format)
            if (chunks != null) {
                var offset = 0
                for (chunk in chunks) {
                    ExportConverters.writeRows(writer, format, chunk, offset, sink)
                    offset += chunk.size
                }
            } else {
                ExportConverters.writeRows(writer, format, rows, 0, sink)
            }
            ExportConverters.writeFooter(writer, format, sink)
        }
        return writer.toString()
    }

    @Test
    fun `streaming CSV produces header and data rows`() {
        val result = streamToString("csv", sampleRows)
        val lines = result.lines().filter { it.isNotBlank() }
        assertEquals("id,timestamp,iso_time,latitude,longitude,accuracy,altitude,speed,bearing,battery,battery_status,note", lines[0])
        assertEquals(3, lines.size)
        assertTrue(lines[1].startsWith("0,1700000000,"))
        assertTrue(lines[1].contains("52.52"))
    }

    @Test
    fun `streaming GeoJSON produces valid structure`() {
        val result = streamToString("geojson", sampleRows)
        assertTrue(result.contains("\"type\": \"FeatureCollection\""))
        assertTrue(result.contains("\"type\": \"Feature\""))
        assertTrue(result.contains("[13.405, 52.52]"))
    }

    @Test
    fun `streaming GPX produces valid XML`() {
        val result = streamToString("gpx", sampleRows)
        assertTrue(result.contains("<?xml version=\"1.0\""))
        assertTrue(result.contains("<trkpt lat=\"52.520000\" lon=\"13.405000\">"))
        assertTrue(result.contains("</trkseg>"))
        assertTrue(result.trimEnd().endsWith("</gpx>"))
    }

    @Test
    fun `streaming KML collects coords and writes LineString in footer`() {
        val result = streamToString("kml", sampleRows)
        assertTrue(result.contains("<kml xmlns="))
        assertTrue(result.contains("<LineString>"))
        assertTrue(result.contains("13.405,52.52,34"))
        // Point placemarks written inline
        val placemarkCount = Regex("<Placemark>").findAll(result).count()
        assertEquals(3, placemarkCount) // 2 point placemarks + 1 LineString placemark
        assertTrue(result.trimEnd().endsWith("</kml>"))
    }

    @Test
    fun `streaming with multiple chunks produces correct output`() {
        val chunk1 = listOf(sampleRows[0])
        val chunk2 = listOf(sampleRows[1])

        val csvResult = streamToString("csv", emptyList(), chunks = listOf(chunk1, chunk2))
        val csvLines = csvResult.lines().filter { it.isNotBlank() }
        assertEquals(3, csvLines.size)
        assertTrue(csvLines[1].startsWith("0,"))
        assertTrue(csvLines[2].startsWith("1,"))

        val geojsonResult = streamToString("geojson", emptyList(), chunks = listOf(chunk1, chunk2))
        // A chunk boundary is invisible in the output: two rows, two features, whichever chunk they came in.
        assertTrue(geojsonResult.contains("[13.405, 52.52]"))
        assertTrue(geojsonResult.contains("[2.3522, 48.8566]"))
        assertEquals(2, Regex("\"type\": \"Feature\"").findAll(geojsonResult).count())

        val gpxResult = streamToString("gpx", emptyList(), chunks = listOf(chunk1, chunk2))
        assertTrue(gpxResult.contains("lat=\"52.520000\""))
        assertTrue(gpxResult.contains("lat=\"48.856600\""))

        val kmlResult = streamToString("kml", emptyList(), chunks = listOf(chunk1, chunk2))
        assertTrue(kmlResult.contains("13.405,52.52,34"))
        assertTrue(kmlResult.contains("2.3522,48.8566,40"))
    }

    @Test
    fun `streaming with empty rows produces valid structure`() {
        for (format in listOf("csv", "geojson", "gpx", "kml")) {
            val result = streamToString(format, emptyList())
            assertTrue("$format should produce non-empty output", result.isNotBlank())
        }

        val csvResult = streamToString("csv", emptyList())
        val csvLines = csvResult.lines().filter { it.isNotBlank() }
        assertEquals(1, csvLines.size) // header only

        val geojsonResult = streamToString("geojson", emptyList())
        assertTrue(geojsonResult.contains("FeatureCollection"))
        assertTrue("an empty export is a FeatureCollection with no features", geojsonResult.contains("\"features\": ["))
        assertEquals(0, Regex("\"type\": \"Feature\"").findAll(geojsonResult).count())
    }

    @Test
    fun `streaming handles missing fields gracefully`() {
        val sparse = listOf(mapOf<String, Any?>("latitude" to 52.0, "longitude" to 13.0, "timestamp" to 1700000000L))
        for (format in listOf("csv", "geojson", "gpx", "kml")) {
            // Should not throw
            streamToString(format, sparse)
        }
    }

    @Test(expected = IllegalArgumentException::class)
    fun `writeHeader throws for unknown format`() {
        ExportConverters.writeHeader(StringWriter(), "xml")
    }

    @Test
    fun `convert includes bearing and battery_status across formats`() {
        val csv = ExportConverters.convert("csv", sampleRows)
        assertTrue(csv.lines()[1].endsWith(",Charging,")) // battery_status label, then empty note (last column)
        val gj = ExportConverters.convert("geojson", sampleRows)
        assertTrue(gj.contains("\"bearing\": 180")) // whole double -> no trailing ".0"
        assertTrue(gj.contains("\"battery_status\": \"Charging\""))
        val gpx = ExportConverters.convert("gpx", sampleRows)
        assertTrue(gpx.contains("<bearing>180</bearing>"))
        assertTrue(gpx.contains("<battery_status>Charging</battery_status>"))
        val kml = ExportConverters.convert("kml", sampleRows)
        assertTrue(kml.contains("<Data name=\"bearing\"><value>180</value></Data>"))
        assertTrue(kml.contains("<Data name=\"battery_status\"><value>Charging</value></Data>"))
    }

    // Golden files in src/test/resources/golden/export/ pin the trip output. Structure/formatting
    // was captured from the JS serializer before the port; battery_status and KML <ExtendedData>
    // were added by hand afterwards (PR F) - the JS never emitted those. So: JS-derived-then-
    // extended, not raw JS output. convertTrips must reproduce them.

    /** Mirrors the original JS golden-capture fixture, plus battery_status. */
    private val tripFixture = listOf(
        TripExport(1, "#3B82F6", listOf(
            mapOf("latitude" to 48.137154, "longitude" to 11.576124, "timestamp" to 1700000000L, "accuracy" to 8.5, "altitude" to 520.2, "speed" to 1.4, "bearing" to 270.5, "battery" to 91L, "battery_status" to 2L),
            mapOf("latitude" to 48.138001, "longitude" to 11.577003, "timestamp" to 1700000060L, "accuracy" to 12.0, "altitude" to 525.0, "speed" to 2.0, "bearing" to 275.0, "battery" to 90L, "battery_status" to 3L)
        )),
        TripExport(2, "#10B981", listOf(
            mapOf("latitude" to 48.14, "longitude" to 11.58, "timestamp" to 1700001000L, "accuracy" to 5.0, "altitude" to 530.0, "speed" to 3.0, "bearing" to 10.0, "battery" to 88L, "battery_status" to 1L),
            mapOf("latitude" to 48.1405, "longitude" to 11.5811, "timestamp" to 1700001060L, "accuracy" to 6.2, "altitude" to 0.0, "speed" to 0.0, "bearing" to 0.0, "battery" to 87L, "battery_status" to 0L)
        ))
    )

    private fun golden(name: String): String =
        javaClass.getResource("/golden/export/$name")!!.readText()

    /** Normalize CRLF and the non-deterministic GPX <metadata> export time. */
    private fun norm(s: String): String =
        s.replace("\r\n", "\n").replace(Regex("(?s)(<metadata>.*?<time>).*?(</time>)"), "$1NORM$2")

    @Test
    fun `convertTrips csv matches JS golden`() {
        assertEquals(norm(golden("trip.csv")), norm(TripConverters.convertTrips("csv", tripFixture)))
    }

    @Test
    fun `convertTrips geojson matches JS golden`() {
        assertEquals(norm(golden("trip.geojson")), norm(TripConverters.convertTrips("geojson", tripFixture)))
    }

    @Test
    fun `convertTrips gpx matches JS golden`() {
        assertEquals(norm(golden("trip.gpx")), norm(TripConverters.convertTrips("gpx", tripFixture)))
    }

    @Test
    fun `convertTrips kml matches JS golden`() {
        assertEquals(norm(golden("trip.kml")), norm(TripConverters.convertTrips("kml", tripFixture)))
    }

    /** A note each format escapes differently and a point with nothing but its position, as a phone without fixes for them records. */
    private val noteFixture = listOf(
        TripExport(1, "#3B82F6", listOf(
            mapOf("latitude" to 52.520008, "longitude" to 13.404954, "timestamp" to 1700000000L, "accuracy" to 4.5, "altitude" to 34.1, "speed" to 0.8, "bearing" to 90.0, "battery" to 64L, "battery_status" to 1L, "note" to "Café 🦌, \"big\" <antlers> & more"),
            mapOf("latitude" to 52.5205, "longitude" to 13.4061, "timestamp" to 1700000120L)
        ))
    )

    @Test
    fun `convertTrips with a note and unknown values matches the golden files the browser also reads`() {
        for (format in listOf("csv", "geojson", "gpx", "kml")) {
            assertEquals(format, norm(golden("trip-note.$format")), norm(TripConverters.convertTrips(format, noteFixture)))
        }
    }

    /** Every point of both trip fixtures, the note and the point without fixes included. */
    private val pointFixture = tripFixture.flatMap { it.rows } + noteFixture.flatMap { it.rows }

    @Test
    fun `convert matches the golden files the browser also reads`() {
        for (format in listOf("csv", "geojson", "gpx", "kml")) {
            assertEquals(format, norm(golden("points.$format")), norm(ExportConverters.convert(format, pointFixture)))
        }
    }

    // --- Trip-export edge cases (no trips / empty trip) ---

    @Test
    fun `convertTrips with no trips produces valid empty output`() {
        assertEquals(
            "trip,id,timestamp,iso_time,latitude,longitude,accuracy,altitude,speed,bearing,battery,battery_status,note",
            TripConverters.convertTrips("csv", emptyList()).trim()
        )
        assertTrue(TripConverters.convertTrips("geojson", emptyList()).contains("\"features\": []"))
        val gpx = TripConverters.convertTrips("gpx", emptyList())
        assertTrue(gpx.startsWith("<?xml") && gpx.trimEnd().endsWith("</gpx>"))
        assertTrue(TripConverters.convertTrips("kml", emptyList()).trimEnd().endsWith("</kml>"))
    }

    @Test
    fun `convertTrips with an empty trip emits no points and stays well-formed`() {
        val trips = listOf(TripExport(1, "#3B82F6", emptyList()))
        assertEquals(1, TripConverters.convertTrips("csv", trips).lines().filter { it.isNotBlank() }.size)
        assertTrue(TripConverters.convertTrips("geojson", trips).contains("\"features\": []"))
        // GPX/KML still open the trip's track/folder with no points inside; just verify it stays well-formed
        val gpx = TripConverters.convertTrips("gpx", trips)
        assertTrue(gpx.contains("<name>Trip 1</name>") && gpx.trimEnd().endsWith("</gpx>"))
        val kml = TripConverters.convertTrips("kml", trips)
        assertTrue(kml.contains("<name>Trip 1</name>") && kml.trimEnd().endsWith("</kml>"))
    }
}
