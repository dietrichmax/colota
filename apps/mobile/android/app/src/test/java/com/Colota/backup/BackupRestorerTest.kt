/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

package com.Colota.backup

import android.content.ContentValues
import androidx.test.core.app.ApplicationProvider
import com.Colota.colotaserver.sync.ColotaState
import com.Colota.data.ColotaTables
import com.Colota.data.DatabaseHelper
import com.Colota.util.AppLogger
import com.Colota.util.SecureStorageHelper
import io.mockk.Runs
import io.mockk.every
import io.mockk.just
import io.mockk.mockk
import io.mockk.mockkObject
import io.mockk.slot
import io.mockk.unmockkObject
import io.mockk.verify
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.io.OutputStream
import java.util.zip.ZipEntry
import java.util.zip.ZipOutputStream

@RunWith(RobolectricTestRunner::class)
class BackupRestorerTest {

    private lateinit var db: DatabaseHelper
    private lateinit var secureStorage: SecureStorageHelper
    private lateinit var builder: BackupBuilder
    private lateinit var restorer: BackupRestorer

    private val context get() = ApplicationProvider.getApplicationContext<android.content.Context>()
    private val password = "correct horse battery staple".toCharArray()

    @Before
    fun setUp() {
        resetDbSingleton()
        mockkObject(AppLogger)
        every { AppLogger.d(any(), any()) } just Runs
        every { AppLogger.i(any(), any()) } just Runs
        every { AppLogger.w(any(), any()) } just Runs
        every { AppLogger.e(any(), any(), any()) } just Runs

        val context = ApplicationProvider.getApplicationContext<android.content.Context>()
        db = DatabaseHelper.getInstance(context)

        secureStorage = mockk(relaxed = true)
        every { secureStorage.exportPlaintextForBackup() } returns mapOf(
            "auth_type" to "bearer",
            "auth_bearer_token" to "secret-token-99",
        )

        builder = BackupBuilder(context, db, secureStorage)
        restorer = BackupRestorer(context, secureStorage)
    }

    @After
    fun tearDown() {
        DatabaseHelper.getInstance(
            ApplicationProvider.getApplicationContext<android.content.Context>()
        ).close()
        resetDbSingleton()
        unmockkObject(AppLogger)
    }

    @Test
    fun `round-trip restores rows seeded before backup`() {
        seedDatabase(latPrefix = 51.0)
        val backup = backupBytes()

        val context = ApplicationProvider.getApplicationContext<android.content.Context>()
        DatabaseHelper.getInstance(context).writableDatabase
            .delete(DatabaseHelper.TABLE_LOCATIONS, null, null)
        assertEquals(0, countLocations())

        restorer.restore(ByteArrayInputStream(backup), password)

        assertEquals(10, countLocations())
        assertEquals("dark", DatabaseHelper.getInstance(context).getSetting("themeMode"))
    }

    @Test
    fun `a new point after a restore never reuses an id, since Colota Server knows points by their id`() {
        seedDatabase(latPrefix = 51.0)
        val backup = backupBytes()
        repeat(5) { insertLocation() }

        restorer.restore(ByteArrayInputStream(backup), password)

        assertEquals(16L, insertLocation())
    }

    @Test
    fun `a backup taken before any point was saved still keeps the ids rising`() {
        val backup = backupBytes()
        seedDatabase(latPrefix = 51.0)

        restorer.restore(ByteArrayInputStream(backup), password)

        assertEquals(11L, insertLocation())
    }

    @Test
    fun `a restore keeps every Colota Server table of this phone, since the archive's belong to keys it may not hold`() {
        seedDatabase(latPrefix = 51.0)
        saveColotaState(account = "archive", takeover = ColotaState.MADE_HERE)
        val backup = backupBytes()
        db.writableDatabase.delete("colota_state", null, null)
        saveColotaState(account = "live", takeover = ColotaState.MADE_HERE)
        db.writableDatabase.execSQL(
            "INSERT INTO colota_days (day, series, upload_base, dirty, over, edits) VALUES (20787, 's', 0, 0, 0, 0)"
        )
        db.writableDatabase.execSQL(
            "INSERT INTO colota_blocks (hash, day, series, first, last, count, kind, replaces, bytes, state) " +
                "VALUES ('block', 20787, 's', 0, 60, 1, 'sync', '', x'00', 0)"
        )
        // Without its entry the points a delete moved to colota_trash would come back with the next sync.
        db.writableDatabase.execSQL("INSERT INTO colota_phone_trash (entry, content) VALUES ('unsent', '{}')")

        restorer.restore(ByteArrayInputStream(backup), password)

        assertEquals("live", colotaQuery("SELECT account FROM colota_state"))
        assertEquals("20787", colotaQuery("SELECT day FROM colota_days"))
        assertEquals("block", colotaQuery("SELECT hash FROM colota_blocks"))
        assertEquals("unsent", colotaQuery("SELECT entry FROM colota_phone_trash"))
    }

    @Test
    fun `a restore forgets the synced places list, so the next sync joins the restored places to the account's`() {
        seedDatabase(latPrefix = 51.0)
        saveColotaState(account = "live", takeover = ColotaState.MADE_HERE)
        db.writableDatabase.execSQL("INSERT INTO colota_places (id, version, list, behind) VALUES (1, 3, 'archive', 0)")
        val backup = backupBytes()
        db.writableDatabase.execSQL("UPDATE colota_places SET version = 7, list = 'live'")

        restorer.restore(ByteArrayInputStream(backup), password)

        // With either list a place named since the backup would read as deleted on this phone.
        assertEquals("0", colotaQuery("SELECT COUNT(*) FROM colota_places"))
        assertEquals("live", colotaQuery("SELECT account FROM colota_state"))
    }

    @Test
    fun `a fresh account sends the restored points, so restoring right after creating it brings the history up`() {
        seedDatabase(latPrefix = 51.0)
        val backup = backupBytes()
        saveColotaState(account = "live", takeover = ColotaState.MADE_HERE)

        restorer.restore(ByteArrayInputStream(backup), password)

        assertEquals("0 0", colotaQuery("SELECT seen_id || ' ' || base_id FROM colota_state"))
    }

    @Test
    fun `an account that gave points to days never sends restored ones, whose ids can lie inside those days`() {
        seedDatabase(latPrefix = 51.0)
        val backup = backupBytes()
        saveColotaState(account = "live", takeover = ColotaState.MADE_HERE)
        db.writableDatabase.execSQL(
            "INSERT INTO colota_days (day, series, upload_base, dirty, over, edits) VALUES (20787, 's', 0, 0, 0, 0)"
        )

        restorer.restore(ByteArrayInputStream(backup), password)

        assertEquals("10 10", colotaQuery("SELECT seen_id || ' ' || base_id FROM colota_state"))
    }

    @Test
    fun `a phone that took over an account never sends restored points, as its history is the server's`() {
        seedDatabase(latPrefix = 51.0)
        val backup = backupBytes()
        saveColotaState(account = "live", takeover = ColotaState.TAKEN_OVER)

        restorer.restore(ByteArrayInputStream(backup), password)

        assertEquals("10 10", colotaQuery("SELECT seen_id || ' ' || base_id FROM colota_state"))
    }

    @Test
    fun `restored points never count as the account's history, so a bulk delete can't take points the server lacks`() {
        seedDatabase(latPrefix = 51.0)
        db.writableDatabase.execSQL("INSERT INTO colota_history (id) VALUES (1), (2)")
        val backup = backupBytes()
        db.writableDatabase.delete("colota_history", null, null)
        saveColotaState(account = "live", takeover = ColotaState.TAKEN_OVER)
        db.writableDatabase.execSQL("INSERT INTO colota_history (id) VALUES (3), (4), (5)")

        restorer.restore(ByteArrayInputStream(backup), password)

        assertEquals("0", colotaQuery("SELECT COUNT(*) FROM locations WHERE ${ColotaTables.BACKED_UP}"))
    }

    @Test
    fun `a phone without Colota Server drops the archive's sync state and syncs nothing`() {
        seedDatabase(latPrefix = 51.0)
        saveColotaState(account = "archive", takeover = ColotaState.MADE_HERE)
        val backup = backupBytes()
        db.writableDatabase.delete("colota_state", null, null)

        restorer.restore(ByteArrayInputStream(backup), password)

        assertEquals("0", colotaQuery("SELECT COUNT(*) FROM colota_state"))
    }

    @Test
    fun `a restore onto a new phone keeps the backup's ids, so deleted points never come back as new`() {
        seedDatabase(latPrefix = 51.0)
        db.writableDatabase.delete(DatabaseHelper.TABLE_LOCATIONS, "id > 5", null)
        val backup = backupBytes()
        val context = ApplicationProvider.getApplicationContext<android.content.Context>()
        db.close()
        resetDbSingleton()
        context.deleteDatabase(DatabaseHelper.DATABASE_NAME)

        restorer.restore(ByteArrayInputStream(backup), password)

        assertEquals(11L, insertLocation())
    }

    @Test
    fun `describe reads the manifest and replaces nothing`() {
        seedDatabase(latPrefix = 51.0)
        val backup = backupBytes()
        val before = countLocations()

        val manifest = restorer.describe(ByteArrayInputStream(backup), password)

        assertEquals(DatabaseHelper.DATABASE_VERSION, manifest.getJSONObject("schema").getInt("db"))
        assertTrue(manifest.getString("createdAt").isNotEmpty())
        assertEquals(before, countLocations())
    }

    // A wrong password has to fail here, before anything is stopped or swapped.
    @Test
    fun `describe rejects a wrong password and leaves the database untouched`() {
        seedDatabase(latPrefix = 51.0)
        val backup = backupBytes()
        val before = countLocations()

        try {
            restorer.describe(ByteArrayInputStream(backup), "not-the-password".toCharArray())
            fail("expected a wrong password to be rejected")
        } catch (e: BackupException) {
            assertEquals(BackupError.WRONG_PASSWORD, e.error)
        }

        assertEquals(before, countLocations())
    }

    @Test
    fun `describe reports the decryptor's error even when the archive ends before the error is known`() {
        val crypto = mockk<BackupCrypto>()
        every { crypto.decrypt(any(), any(), any()) } answers {
            secondArg<OutputStream>().close()
            Thread.sleep(200)
            throw BackupException(BackupError.WRONG_PASSWORD, "Wrong password")
        }

        val e = assertThrows(BackupException::class.java) {
            BackupRestorer(context, secureStorage, crypto).describe(ByteArrayInputStream(ByteArray(0)), password)
        }

        assertEquals(BackupError.WRONG_PASSWORD, e.error)
    }

    // Once the manifest is read the pipe closes, so the decryptor always fails on a longer archive.
    @Test
    fun `describe returns the manifest although the decryptor fails behind it`() {
        val archive = ByteArrayOutputStream().also { out ->
            ZipOutputStream(out).use {
                it.putNextEntry(ZipEntry("manifest.json"))
                it.write("""{"createdAt":"today"}""".toByteArray())
            }
        }.toByteArray()
        val crypto = mockk<BackupCrypto>()
        every { crypto.decrypt(any(), any(), any()) } answers {
            secondArg<OutputStream>().write(archive)
            throw IOException("Pipe closed")
        }

        val manifest = BackupRestorer(context, secureStorage, crypto).describe(ByteArrayInputStream(ByteArray(0)), password)

        assertEquals("today", manifest.getString("createdAt"))
    }

    // The reader has every entry before the archive ends; closing the pipe there would fail the decryptor.
    @Test
    fun `restore waits for the end of the archive when its last bytes come late`() {
        seedDatabase(latPrefix = 51.0)
        val zip = ByteArrayOutputStream().also { BackupCrypto().decrypt(ByteArrayInputStream(backupBytes()), it, password) }.toByteArray()
        val crypto = mockk<BackupCrypto>()
        every { crypto.decrypt(any(), any(), any()) } answers {
            val out = secondArg<OutputStream>()
            out.write(zip, 0, zip.size - 10)
            out.flush()
            Thread.sleep(300)
            out.write(zip, zip.size - 10, 10)
        }

        BackupRestorer(context, secureStorage, crypto).restore(ByteArrayInputStream(ByteArray(0)), password)

        assertEquals(10, countLocations())
    }

    @Test
    fun `restore re-imports secrets via SecureStorageHelper`() {
        seedDatabase(latPrefix = 51.0)
        val backup = backupBytes()

        val captured = slot<Map<String, String>>()
        every { secureStorage.importPlaintextFromBackup(capture(captured)) } just Runs

        restorer.restore(ByteArrayInputStream(backup), password)

        verify { secureStorage.importPlaintextFromBackup(any()) }
        assertEquals("bearer", captured.captured["auth_type"])
        assertEquals("secret-token-99", captured.captured["auth_bearer_token"])
    }

    @Test
    fun `wrong password leaves live database untouched`() {
        seedDatabase(latPrefix = 51.0)
        val originalCount = countLocations()
        val backup = backupBytes()

        try {
            restorer.restore(ByteArrayInputStream(backup), "wrong".toCharArray())
            fail("Expected WRONG_PASSWORD")
        } catch (e: BackupException) {
            assertEquals(BackupError.WRONG_PASSWORD, e.error)
        }

        assertEquals(originalCount, countLocations())
    }

    @Test
    fun `a restore stops before the storage is full and replaces nothing, as a small archive can unpack to any size`() {
        seedDatabase(latPrefix = 51.0)
        // Larger than the pipe between decryptor and reader, as real backups are, so the decryptor is still writing.
        val random = java.util.Random(1)
        val sqlite = db.writableDatabase
        repeat(1_000) { i ->
            val note = ByteArray(3_000).also(random::nextBytes).joinToString("") { "%02x".format(it) }
            sqlite.execSQL(
                "INSERT INTO locations (latitude, longitude, timestamp, created_at, note) VALUES (51.0, 13.4, ?, 0, ?)",
                arrayOf<Any>(1_700_000_000L + i, note)
            )
        }
        val originalCount = countLocations()
        val backup = backupBytes()
        val context = ApplicationProvider.getApplicationContext<android.content.Context>()

        try {
            BackupRestorer(context, secureStorage, freeBytes = { 50L * 1024 * 1024 })
                .restore(ByteArrayInputStream(backup), password)
            fail("Expected NO_SPACE")
        } catch (e: BackupException) {
            assertEquals(BackupError.NO_SPACE, e.error)
        }

        assertEquals(originalCount, countLocations())
        assertTrue(!java.io.File(context.cacheDir, "restore_temp").exists())
    }

    @Test
    fun `bad magic is rejected before any DB swap`() {
        seedDatabase(latPrefix = 51.0)
        val originalCount = countLocations()
        val backup = backupBytes()
        backup[0] = 'X'.code.toByte()

        try {
            restorer.restore(ByteArrayInputStream(backup), password)
            fail("Expected BAD_MAGIC")
        } catch (e: BackupException) {
            assertEquals(BackupError.BAD_MAGIC, e.error)
        }

        assertEquals(originalCount, countLocations())
    }

    @Test
    fun `restore_temp is cleaned up on success`() {
        seedDatabase(latPrefix = 51.0)
        val backup = backupBytes()

        restorer.restore(ByteArrayInputStream(backup), password)

        val context = ApplicationProvider.getApplicationContext<android.content.Context>()
        val workDir = java.io.File(context.cacheDir, "restore_temp")
        assertTrue("workDir must be removed after restore", !workDir.exists())
    }

    @Test
    fun `restore_temp is cleaned up on wrong password`() {
        seedDatabase(latPrefix = 51.0)
        val backup = backupBytes()

        try {
            restorer.restore(ByteArrayInputStream(backup), "wrong".toCharArray())
        } catch (_: BackupException) {
            // expected
        }

        val context = ApplicationProvider.getApplicationContext<android.content.Context>()
        val workDir = java.io.File(context.cacheDir, "restore_temp")
        assertTrue("workDir must be removed even on failure", !workDir.exists())
    }

    private fun seedDatabase(latPrefix: Double) {
        val sqlite = db.writableDatabase
        for (i in 0..9) {
            val values = ContentValues().apply {
                put("latitude", latPrefix + i * 0.001)
                put("longitude", 13.4 + i * 0.001)
                put("accuracy", 5)
                put("timestamp", System.currentTimeMillis() / 1000 + i)
                put("created_at", System.currentTimeMillis())
                put("sent", 0)
            }
            val id = sqlite.insert(DatabaseHelper.TABLE_LOCATIONS, null, values)
            check(id != -1L) { "seed insert failed at row $i" }
        }
        db.saveSetting("themeMode", "dark")
    }

    private fun insertLocation(): Long {
        val context = ApplicationProvider.getApplicationContext<android.content.Context>()
        val values = ContentValues().apply {
            put("latitude", 52.0)
            put("longitude", 13.4)
            put("timestamp", System.currentTimeMillis() / 1000)
            put("created_at", System.currentTimeMillis())
        }
        return DatabaseHelper.getInstance(context).writableDatabase
            .insertOrThrow(DatabaseHelper.TABLE_LOCATIONS, null, values)
    }

    private fun saveColotaState(account: String, takeover: Int) {
        val values = ContentValues().apply {
            put("id", 1)
            put("account", account)
            put("device", "device")
            put("key_check", "check")
            put("takeover", takeover)
            put("registered", 1)
            put("seen_id", 0)
            put("base_id", 0)
        }
        db.writableDatabase.insertOrThrow("colota_state", null, values)
    }

    private fun colotaQuery(sql: String): String {
        val context = ApplicationProvider.getApplicationContext<android.content.Context>()
        return DatabaseHelper.getInstance(context).readableDatabase.rawQuery(sql, null)
            .use { it.moveToFirst(); it.getString(0) }
    }

    private fun backupBytes(): ByteArray {
        return ByteArrayOutputStream().apply {
            builder.build(this, password)
        }.toByteArray()
    }

    private fun countLocations(): Int {
        val context = ApplicationProvider.getApplicationContext<android.content.Context>()
        return DatabaseHelper.getInstance(context).writableDatabase
            .rawQuery("SELECT COUNT(*) FROM ${DatabaseHelper.TABLE_LOCATIONS}", null).use {
                if (it.moveToFirst()) it.getInt(0) else 0
            }
    }

    private fun resetDbSingleton() {
        val field = DatabaseHelper::class.java.getDeclaredField("INSTANCE")
        field.isAccessible = true
        field.set(null, null)
    }
}
