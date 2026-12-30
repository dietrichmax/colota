package com.Colota.bridge

import android.content.Context
import android.database.sqlite.SQLiteFullException
import android.net.Uri
import androidx.test.core.app.ApplicationProvider
import com.Colota.data.DatabaseHelper
import com.Colota.importer.LocationImporter
import com.Colota.importer.DAWARICH_MANIFEST
import com.Colota.importer.GEOPULSE_METADATA
import com.Colota.importer.dawarichPoint
import com.Colota.importer.geoPulseGpsData
import com.Colota.importer.geoPulsePoint
import com.Colota.importer.zipArchive
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.BridgeReactContext
import com.facebook.react.bridge.JavaOnlyMap
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReadableMap
import io.mockk.every
import io.mockk.mockk
import io.mockk.mockkObject
import io.mockk.mockkStatic
import io.mockk.slot
import io.mockk.unmockkObject
import io.mockk.unmockkStatic
import io.mockk.verify
import kotlinx.coroutines.sync.Mutex
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.shadows.ShadowLog
import java.io.File

@RunWith(RobolectricTestRunner::class)
class ImportServiceModuleTest {

    private companion object {
        const val THREE_CSV = "lat,lon,tst\n52.5,13.4,1704110400\n52.6,13.5,1704110460\n52.7,13.6,1704110520\n"
    }

    private val context = ApplicationProvider.getApplicationContext<Context>()
    private val stagingFile = File(context.cacheDir, "import/rows.db")
    private lateinit var db: DatabaseHelper
    private lateinit var module: ImportServiceModule

    @Before
    fun setUp() {
        DatabaseHelper::class.java.getDeclaredField("INSTANCE").apply { isAccessible = true }.set(null, null)
        mockkStatic(Arguments::class)
        every { Arguments.createMap() } answers { JavaOnlyMap() }
        db = DatabaseHelper.getInstance(context)
        module = ImportServiceModule(BridgeReactContext(context))
    }

    @After
    fun tearDown() {
        module.invalidate()
        DatabaseHelper.setRestoreInProgress(false)
        db.close()
        unmockkStatic(Arguments::class)
    }

    // The module answers before it unlocks, so a call right after an answer could still read the lock as busy.
    private fun awaitUnlock() {
        val lock = ImportServiceModule::class.java.getDeclaredField("operationMutex")
            .apply { isAccessible = true }.get(module) as Mutex
        val deadline = System.currentTimeMillis() + 5_000
        while (lock.isLocked) {
            check(System.currentTimeMillis() < deadline) { "the import lock was never released" }
            Thread.sleep(5)
        }
    }

    private fun stage(name: String = "three.csv", bytes: ByteArray = THREE_CSV.toByteArray()): ReadableMap {
        awaitUnlock()
        val file = File(context.cacheDir, name)
        file.writeBytes(bytes)
        val promise = mockk<Promise>(relaxed = true)
        module.importLocationsFromFile(Uri.fromFile(file).toString(), promise)
        val preview = slot<ReadableMap>()
        verify(timeout = 5_000) { promise.resolve(capture(preview)) }
        return preview.captured
    }

    private fun commit(asQueued: Boolean = false): Promise {
        awaitUnlock()
        return mockk<Promise>(relaxed = true).also { module.commitImport(asQueued, it) }
    }

    @Test
    fun `a failed commit drops the staged file, so the next press asks for the file again`() {
        stage()
        DatabaseHelper.setRestoreInProgress(true)

        val failed = commit()
        verify(timeout = 5_000) { failed.reject("E_IMPORT_COMMIT_FAILED", any<String>(), any<Throwable>()) }
        DatabaseHelper.setRestoreInProgress(false)

        val again = commit()
        verify(timeout = 5_000) { again.reject("E_IMPORT_NO_PENDING", any<String>()) }
        assertFalse(stagingFile.exists())
    }

    @Test
    fun `a commit that fills the storage says so, since choosing the file again would fill it again`() {
        stage()
        mockkObject(LocationImporter)
        try {
            every { LocationImporter.commit(any(), any(), any()) } throws SQLiteFullException()

            val failed = commit()

            verify(timeout = 5_000) { failed.reject("E_IMPORT_NO_SPACE", any<String>(), any<Throwable>()) }
        } finally {
            unmockkObject(LocationImporter)
        }
    }

    @Test
    fun `queueing without a server keeps the staged file, so the import can go in without queueing`() {
        stage()

        val queued = commit(asQueued = true)
        verify(timeout = 5_000) { queued.reject("E_IMPORT_SYNC_UNAVAILABLE", any<String>()) }

        val plain = commit()
        verify(timeout = 5_000) { plain.resolve(3) }
        assertEquals(3, db.getStats().total)
        assertFalse(stagingFile.exists())
    }

    @Test
    fun `Dawarich points are never offered for upload, as they came from a server Colota may send to`() {
        db.saveSetting("endpoint", "https://dawarich.example.com/api/v1/owntracks/points")
        assertTrue(stage().getBoolean("canQueueForSync"))
        val archive = zipArchive(
            "manifest.json" to DAWARICH_MANIFEST,
            "points/2024/2024-01.jsonl" to (0 until 3).joinToString("\n") { dawarichPoint(1_704_110_400L + it) },
        )

        val preview = stage("export.zip", archive)

        assertEquals("dawarich", preview.getString("format"))
        assertFalse(preview.getBoolean("canQueueForSync"))
    }

    @Test
    fun `GeoPulse points are never offered for upload either, as GeoPulse is a server Colota may send to`() {
        db.saveSetting("endpoint", "https://geopulse.example.com/api/owntracks")
        assertTrue(stage().getBoolean("canQueueForSync"))
        val archive = zipArchive(
            "metadata.json" to GEOPULSE_METADATA,
            "raw-gps-data.json" to geoPulseGpsData(geoPulsePoint("2024-01-01T12:00:00Z")),
        )

        val preview = stage("geopulse-export.zip", archive)

        assertEquals("geopulse", preview.getString("format"))
        assertFalse(preview.getBoolean("canQueueForSync"))
    }

    @Test
    fun `a file too large to read in memory is refused and frees the import, rather than taking the app and its tracking down`() {
        mockkObject(LocationImporter)
        try {
            every { LocationImporter.preview(any(), any(), any(), any(), any(), any()) } throws OutOfMemoryError()
            val file = File(context.cacheDir, "huge.zip").apply { writeBytes(THREE_CSV.toByteArray()) }
            val promise = mockk<Promise>(relaxed = true)

            module.importLocationsFromFile(Uri.fromFile(file).toString(), promise)

            verify(timeout = 5_000) { promise.reject("E_IMPORT_FAILED", any<String>(), any<Throwable>()) }
        } finally {
            unmockkObject(LocationImporter)
        }
        assertEquals(3, stage().getInt("newRows"))
    }

    @Test
    fun `a preview stopped for lack of storage says so, as the file itself is readable`() {
        mockkObject(LocationImporter)
        try {
            every { LocationImporter.preview(any(), any(), any(), any(), any(), any()) } throws SQLiteFullException()
            val file = File(context.cacheDir, "large.csv").apply { writeBytes(THREE_CSV.toByteArray()) }
            val promise = mockk<Promise>(relaxed = true)

            module.importLocationsFromFile(Uri.fromFile(file).toString(), promise)

            verify(timeout = 5_000) { promise.reject("E_IMPORT_NO_SPACE", any<String>()) }
        } finally {
            unmockkObject(LocationImporter)
        }
    }

    @Test
    fun `a file that can't be parsed fails with the exception's class and place, as its message quotes the file`() {
        awaitUnlock()
        val broken = """<?xml version="1.0"?><gpx><wpt lat="48.1" lon="11.5"><name>x</annas-home></wpt></gpx>"""
        val file = File(context.cacheDir, "broken.gpx").apply { writeBytes(broken.toByteArray()) }
        val promise = mockk<Promise>(relaxed = true)

        module.importLocationsFromFile(Uri.fromFile(file).toString(), promise)

        val message = slot<String>()
        verify(timeout = 5_000) { promise.reject("E_IMPORT_FAILED", capture(message)) }
        assertTrue(message.captured, message.captured.startsWith("XmlPullParserException at "))
        // The log file is what people share, and a throwable handed to the logger would put its message there.
        val logged = ShadowLog.getLogs().single { it.msg.startsWith("Import preview failed") }
        assertEquals("Import preview failed: ${message.captured}", logged.msg)
        assertNull(logged.throwable)
    }

    @Test
    fun `a discard deletes the staged file, so a preview the user walks away from leaves no copy in the cache`() {
        stage()

        module.cancelImport(mockk(relaxed = true))

        assertFalse(stagingFile.exists())
        val commit = commit()
        verify(timeout = 5_000) { commit.reject("E_IMPORT_NO_PENDING", any<String>()) }
    }

    @Test
    fun `a GPX or KML file that ends too early is staged with a warning, also when nothing in it is new`() {
        val gpx = "<gpx><trk><trkseg><trkpt lat=\"1\" lon=\"1\"><time>2024-01-01T00:00:00Z</time></trkpt>"
        val kml = "<kml><Document><Placemark><TimeStamp><when>2024-01-02T00:00:00Z</when></TimeStamp>" +
            "<Point><coordinates>1,2</coordinates></Point></Placemark>"

        assertFalse(stage("whole.gpx", "$gpx</trkseg></trk></gpx>".toByteArray()).getBoolean("truncated"))
        assertTrue(stage("cut.kml", kml.toByteArray()).getBoolean("truncated"))
        val cut = stage("cut.gpx", gpx.toByteArray())
        assertTrue(cut.getBoolean("truncated"))
        assertEquals(1, cut.getInt("newRows"))
        val committed = commit()
        verify(timeout = 5_000) { committed.resolve(1) }
        val again = stage("cut.gpx", gpx.toByteArray())
        assertEquals(0, again.getInt("newRows"))
        assertTrue(again.getBoolean("truncated"))
        assertTrue(stage("no-points.gpx", "<gpx><trk><trkseg>".toByteArray()).getBoolean("truncated"))
    }
}
