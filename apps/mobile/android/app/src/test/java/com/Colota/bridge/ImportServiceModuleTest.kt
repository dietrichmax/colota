package com.Colota.bridge

import android.content.Context
import android.net.Uri
import androidx.test.core.app.ApplicationProvider
import com.Colota.data.DatabaseHelper
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.BridgeReactContext
import com.facebook.react.bridge.JavaOnlyMap
import com.facebook.react.bridge.Promise
import io.mockk.every
import io.mockk.mockk
import io.mockk.mockkStatic
import io.mockk.unmockkStatic
import io.mockk.verify
import kotlinx.coroutines.sync.Mutex
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import java.io.File

@RunWith(RobolectricTestRunner::class)
class ImportServiceModuleTest {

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

    private fun stage() {
        val file = File(context.cacheDir, "three.csv")
        file.writeText("lat,lon,tst\n52.5,13.4,1704110400\n52.6,13.5,1704110460\n52.7,13.6,1704110520\n")
        val promise = mockk<Promise>(relaxed = true)
        module.importLocationsFromFile(Uri.fromFile(file).toString(), promise)
        verify(timeout = 5_000) { promise.resolve(any()) }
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
    fun `a discard deletes the staged file, so a preview the user walks away from leaves no copy in the cache`() {
        stage()

        module.cancelImport(mockk(relaxed = true))

        assertFalse(stagingFile.exists())
        val commit = commit()
        verify(timeout = 5_000) { commit.reject("E_IMPORT_NO_PENDING", any<String>()) }
    }
}
