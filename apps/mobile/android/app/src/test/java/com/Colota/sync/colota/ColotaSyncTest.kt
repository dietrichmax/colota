package com.Colota.sync.colota

import android.content.Context
import android.database.DatabaseUtils
import androidx.test.core.app.ApplicationProvider
import com.Colota.data.ColotaTables
import com.Colota.data.DatabaseHelper
import com.Colota.importer.ImportRow
import com.Colota.sync.colota.BlockHeader.Companion.DAY
import com.Colota.sync.colota.BlockHeader.Companion.SUMMARY
import com.Colota.sync.colota.BlockPoint.Companion.UNKNOWN
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.async
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import kotlinx.coroutines.withTimeoutOrNull
import org.json.JSONArray
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import java.util.Base64
import java.util.Collections
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.TimeZone
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import kotlin.concurrent.thread
import kotlin.random.Random

/** Software AES keys stand in for the Keystore, which Robolectric doesn't have. */
@RunWith(RobolectricTestRunner::class)
class ColotaSyncTest {

    private class FakeKeystore : ColotaKeys.Keystore {
        val keys = mutableMapOf<String, SecretKey>()

        @Volatile var onKey: (() -> Unit)? = null

        override fun key(alias: String): SecretKey? {
            onKey?.invoke()
            return keys[alias]
        }

        override fun create(alias: String, needsUnlock: Boolean): SecretKey =
            KeyGenerator.getInstance("AES").apply { init(256) }.generateKey().also { keys[alias] = it }

        override fun delete(alias: String) {
            keys.remove(alias)
        }
    }

    private val day = 20787
    private val noon = day * 86_400L + 43_200
    private val lastSecondOf1999 = 946_684_799L
    private val phoneZone = TimeZone.getDefault()
    private val keystore = FakeKeystore()
    private val colotaKeys = ColotaKeys(
        ApplicationProvider.getApplicationContext<Context>().getSharedPreferences("colota_sync_test", Context.MODE_PRIVATE),
        keystore
    )
    private lateinit var db: DatabaseHelper
    private lateinit var sync: ColotaSync
    private val server = FakeServer()

    @Before
    fun setUp() {
        resetSingleton()
        TimeZone.setDefault(TimeZone.getTimeZone("Europe/Berlin"))
        db = DatabaseHelper.getInstance(ApplicationProvider.getApplicationContext())
        colotaKeys.savePhone(PhoneKeys(kemPrivate, signSeed))
        sync = ColotaSync(db, colotaKeys)
        sync.start(card, cardBytes)
    }

    @After
    fun tearDown() {
        server.close()
        db.close()
        resetSingleton()
        TimeZone.setDefault(phoneZone)
    }

    @Test
    fun `new points are sealed into one pending block whose key both readers can open`() {
        save(100, lat = 48.12345678, speed = 1.236, bearing = 359.96, accuracy = 4.5, battery = 80, batteryStatus = 2)
        save(50, lat = 48.1, speed = null, bearing = null, accuracy = null, battery = -1, batteryStatus = 0)

        assertEquals(1, sync.seal(noon))

        val block = pendingBlocks().single()
        val points = open(block)
        assertEquals(listOf(50 to 2, 100 to 1), points.map { it.time to it.upload })
        assertEquals(
            BlockPoint(100, 481_234_568, 115_000_000, 5, 520, 124, 3600, 80, 2, "Europe/Berlin", null, 1),
            points[1]
        )
        val unknowns = points[0]
        assertEquals(
            listOf(UNKNOWN, UNKNOWN, UNKNOWN, UNKNOWN, UNKNOWN),
            listOf(unknowns.accuracy, unknowns.speed, unknowns.bearing, unknowns.battery, unknowns.batteryStatus)
        )
        assertEquals(setOf(card.kem, card.recovery), keyCopies().map { it.first }.toSet())
    }

    @Test
    fun `an infinite speed is sealed as unknown, not as the largest number`() {
        save(100, speed = Double.POSITIVE_INFINITY)
        sync.seal(noon)
        assertEquals(UNKNOWN, open(pendingBlocks().single()).single().speed)
    }

    @Test
    fun `nothing more is sealed until the server holds the block, then only the points after it`() {
        save(100)
        sync.seal(noon)
        save(200)
        save(300)
        assertEquals(0, sync.seal(noon))

        storeAll()
        assertEquals(1, sync.seal(noon))
        val next = pendingBlocks().single()
        assertEquals(listOf(2, 3), open(next).map { it.upload })
        assertEquals(1, keyCopies().map { it.second }.distinct().size)
    }

    @Test
    fun `a day that fails to seal keeps no block and no key and stays dirty, and the other days still go on`() {
        val id = save(100)
        val letters = Random(7)
        val tooLarge = String(CharArray(1_900_000) { 'a' + letters.nextInt(26) })
        db.writableDatabase.execSQL("UPDATE locations SET note = ? WHERE id = ?", arrayOf<Any>(tooLarge, id))
        save(100 - 86_400L)

        assertEquals(1, sync.seal(noon))
        assertEquals(0, count("SELECT COUNT(*) FROM colota_blocks WHERE day = $day"))
        assertEquals(1, count("SELECT COUNT(*) FROM colota_blocks WHERE day = ${day - 1} AND kind = 'day'"))
        assertEquals(2, count("SELECT COUNT(*) FROM colota_key_copies"))
        assertEquals(1, count("SELECT dirty FROM colota_days WHERE day = $day AND key_id IS NULL"))

        db.writableDatabase.execSQL("UPDATE locations SET note = NULL WHERE id = ?", arrayOf(id))
        storeAll()
        assertEquals(1, sync.seal(noon))
        assertEquals(listOf(1), open(pendingBlocks().single()).map { it.upload })
    }

    @Test
    fun `a database restored from another phone seals nothing, since its blocks would carry the wrong card`() {
        save(100)
        colotaKeys.savePhone(PhoneKeys(Random(9).nextBytes(32), Random(10).nextBytes(32)))
        assertEquals(0, sync.seal(noon))
        assertEquals(0, count("SELECT COUNT(*) FROM colota_blocks"))
    }

    @Test
    fun `an over day gets one day block under the month's key that replaces its sync blocks`() {
        save(100)
        sync.seal(noon)
        storeAll()
        save(200)
        sync.seal(noon)
        storeAll()
        val syncKey = keyCopies().single { it.first == card.kem }.second

        assertEquals(1, sync.seal((day + 1) * 86_400L + 3_600))

        val block = pendingBlocks().single()
        val (header, _) = ColotaObjects.openBlock(block, b64(card.sign)) { dayKey(it) }!!
        assertEquals(DAY, header.kind)
        assertEquals(2, header.replaces.size)
        assertEquals(syncKey, header.key)
        assertEquals(listOf(1, 2), open(block).map { it.upload })
    }

    @Test
    fun `a day without new points still gets its day block once it is over`() {
        save(100)
        sync.seal(noon)
        storeAll()
        assertEquals(0, sync.seal(noon))

        assertEquals(1, sync.seal((day + 1) * 86_400L + 3_600))
        val (header, _) = ColotaObjects.openBlock(pendingBlocks().single(), b64(card.sign)) { dayKey(it) }!!
        assertEquals(DAY, header.kind)
    }

    @Test
    fun `a pass leaves no day to plan again, so the next one doesn't read every day's points`() {
        save(100 - 86_400L)
        save(100)
        sync.seal(noon)

        assertEquals(0, count("SELECT COUNT(*) FROM colota_days WHERE dirty = 1 OR (over = 0 AND day < $day)"))
        assertEquals(2, count("SELECT seen_id FROM colota_state"))
    }

    @Test
    fun `a point that arrives after the day block makes a new day block, so it is never left out`() {
        save(100)
        val later = (day + 1) * 86_400L + 3_600
        sync.seal(later)
        storeAll()
        assertEquals(0, sync.seal(later))

        save(200)
        assertEquals(1, sync.seal(later))
        val block = pendingBlocks().single()
        val (header, _) = ColotaObjects.openBlock(block, b64(card.sign)) { dayKey(it) }!!
        assertEquals(DAY to 1, header.kind to header.replaces.size)
        assertEquals(listOf(1, 2), open(block).map { it.upload })
    }

    @Test
    fun `an over day's block comes with a summary of all its points, which the next one replaces`() {
        for (offset in 0L until 600L step 5) save(36_000 + offset, lat = 48.0 + offset * 1e-4)
        val over = (day + 1) * 86_400L + 3_600
        sync.seal(over)
        val (first, firstCounts) = openSummary(pendingSummaries().single())
        assertEquals(listOf(SUMMARY, 1, Int.MAX_VALUE), listOf(first.kind, first.first, first.last))
        assertNotEquals("a series no day block replaces", headerOf(pendingBlocks().single()).series, first.series)
        assertEquals(120, firstCounts.sum())
        storeAll()

        save(50_000)
        sync.seal(over)
        val second = pendingSummaries().single()
        val (header, counts) = openSummary(second)
        assertEquals(first.series, header.series)
        assertEquals(rows("SELECT hash FROM colota_blocks WHERE kind = 'summary' AND state = 1"), header.replaces)
        assertEquals("the late point counts too", 121, counts.sum())
    }

    @Test
    fun `a day that isn't over gets no summary, since the points after it would be missing from it`() {
        save(100)
        save(200)
        sync.seal(noon)

        assertEquals(0, count("SELECT COUNT(*) FROM colota_blocks WHERE kind = 'summary'"))
    }

    @Test
    fun `nothing more is planned for a day while its summary is unsent, since the next summary replaces it`() {
        save(100)
        val over = (day + 1) * 86_400L + 3_600
        sync.seal(over)
        db.writableDatabase.execSQL("UPDATE colota_blocks SET state = 1 WHERE kind != 'summary'")
        save(200)

        assertEquals(0, sync.seal(over))
        db.writableDatabase.execSQL("UPDATE colota_blocks SET state = 1")
        db.writableDatabase.execSQL("UPDATE colota_days SET dirty = 1")
        assertEquals(1, sync.seal(over))
    }

    @Test
    fun `a day that holds a block of another series gets no summary, which would hide that block's points`() {
        save(100)
        db.writableDatabase.execSQL(
            "INSERT INTO colota_blocks (hash, day, series, first, last, count, kind, replaces, state) " +
                "VALUES ('kept', $day, 'other', 1, 1, 1, 'sync', '', 1)"
        )
        sync.seal((day + 1) * 86_400L + 3_600)

        assertEquals(DAY, headerOf(pendingBlocks().single()).kind)
        assertEquals(0, count("SELECT COUNT(*) FROM colota_blocks WHERE kind = 'summary'"))
    }

    @Test
    fun `history is sealed newest day first and stops while enough waits to be sent`() {
        for (past in listOf(3, 2, 1)) save(100 - past * 86_400L)
        save(100)
        val oneBlockAtATime = ColotaSync(db, colotaKeys, maxPendingBytes = 1)

        assertEquals(1, oneBlockAtATime.seal(noon))
        assertEquals(day, ColotaObjects.openBlock(pendingBlocks().single(), b64(card.sign)) { dayKey(it) }!!.first.day)
        assertEquals(0, oneBlockAtATime.seal(noon))

        storeAll()
        assertEquals(3, sync.seal(noon))
    }

    @Test
    fun `upload numbers count from each day's first point, so the server can't tell how many points the phone holds`() {
        save(100 - 86_400L)
        save(100)
        save(200 - 86_400L)
        save(200)
        sync.seal(noon)
        storeAll()
        save(300 - 86_400L)
        save(300)
        sync.seal(noon)

        val today = pendingBlocks().map { open(it) }.single { block -> block.all { it.time >= 300 } }
        assertEquals(listOf(5), today.map { it.upload })
        assertEquals(1, count("SELECT first FROM colota_blocks WHERE day = $day AND state = 1"))
    }

    @Test
    fun `points imported later for a day are sealed after its blocks, even with earlier times`() {
        save(500)
        sync.seal(noon)
        storeAll()
        db.bulkInsertImportedLocations(listOf(ImportRow(day * 86_400L + 100, 48.0, 11.5, 5, 520, 1, 90.0, 50)))

        assertEquals(1, sync.seal(noon))
        assertEquals(listOf(100 to 2), open(pendingBlocks().single()).map { it.time to it.upload })
    }

    @Test
    fun `days the server refuses are not sealed`() {
        save(lastSecondOf1999 - day * 86_400L)
        save(2 * 86_400L + 100)
        assertEquals(0, sync.seal(noon))
    }

    @Test
    fun `a sync state can't be started twice, so a second pairing can't mix two cards`() {
        assertTrue(sync.started())
        assertThrows(android.database.SQLException::class.java) { sync.start(card, cardBytes) }
    }

    @Test
    fun `an unpaired phone keeps no sync state and nothing to send, so pairing again can start a new account`() {
        takeFromHistory(save(50))
        save(100)
        assertEquals(1, sync.seal(noon))
        sync.forget()
        assertFalse(sync.started())
        val tables = listOf(
            ColotaTables.STATE, ColotaTables.DAYS, ColotaTables.BLOCKS, ColotaTables.KEY_COPIES, ColotaTables.HISTORY
        )
        for (table in tables) {
            assertEquals(table, 0L, DatabaseUtils.queryNumEntries(db.readableDatabase, table))
        }
        sync.start(card, cardBytes)
        assertTrue(sync.started())
    }

    @Test
    fun `an unpairing during a backup restore deletes nothing, since the restore copies the live tables`() {
        DatabaseHelper.setRestoreInProgress(true)
        try {
            assertThrows(IllegalStateException::class.java) { sync.forget() }
        } finally {
            DatabaseHelper.setRestoreInProgress(false)
        }
        assertTrue(sync.started())
    }

    @Test
    fun `a card restored from another phone isn't registered, since this phone couldn't sign for it`() = bounded {
        colotaKeys.savePhone(PhoneKeys(Random(7).nextBytes(32), Random(8).nextBytes(32)))
        save(100)

        assertEquals(Answer.Ok(Unit), sync.sync(server.api) { noon })

        assertTrue(server.registered.isEmpty())
        assertTrue(server.batches.isEmpty())
    }

    @Test
    fun `nothing is sent until the server took the card, since it refuses uploads from a phone not on it`() = bounded {
        save(100)
        server.registerStatus = 409
        assertEquals(Answer.Refused(409), sync.sync(server.api) { noon })
        assertTrue(server.batches.isEmpty())

        server.registerStatus = 201
        assertEquals(Answer.Ok(Unit), sync.sync(server.api) { noon })
        save(200)
        assertEquals(Answer.Ok(Unit), sync.sync(server.api) { noon })
        assertEquals(2, server.registered.size)
        server.registered.forEach { assertArrayEquals(cardBytes, it) }
        assertEquals(2, server.blocks.size)
    }

    @Test
    fun `old day keys from a takeover go out, a full server keeps them for later and any other refusal drops them`() =
        bounded {
            oldCopy("kept", 20000)
            val refused = oldCopy("refused", 20000)
            val full = oldCopy("full", 20000)
            server.result = { _, bytes ->
                when {
                    bytes.contentEquals(refused) -> "conflict"
                    bytes.contentEquals(full) -> "over_quota"
                    else -> "stored"
                }
            }

            assertEquals(Answer.Ok(Unit), sync.sync(server.api) { noon })

            assertEquals(listOf(3, 1), server.batches.map { it.first.size })
            assertEquals(listOf("full"), rows("SELECT key_id FROM colota_key_copies"))
        }

    @Test
    fun `a refused copy of a day's own key holds the day, since its blocks can't be read without it`() = bounded {
        save(100)
        server.result = { block, _ -> if (block) "missing_key_copy" else "invalid" }

        assertEquals(Answer.Ok(Unit), sync.sync(server.api) { noon })

        assertEquals(listOf("invalid"), rows("SELECT refused FROM colota_days"))
        assertEquals(2, count("SELECT COUNT(*) FROM colota_key_copies"))
    }

    @Test
    fun `an old day key refused on a day the phone also records never holds that day's own uploads`() = bounded {
        save(100)
        val old = oldCopy("old", day)
        server.result = { _, bytes -> if (bytes.contentEquals(old)) "conflict" else "stored" }

        assertEquals(Answer.Ok(Unit), sync.sync(server.api) { noon })

        assertEquals(0, count("SELECT COUNT(*) FROM colota_days WHERE refused IS NOT NULL"))
        assertEquals(0, count("SELECT COUNT(*) FROM colota_key_copies"))
        assertEquals(1, server.blocks.size)
    }

    @Test
    fun `stored items leave the outbox, a stored day block replaces the sync blocks here and the day keeps its key`() =
        bounded {
            save(100)
            assertEquals(Answer.Ok(Unit), sync.sync(server.api) { noon })
            assertEquals(0, count("SELECT COUNT(*) FROM colota_key_copies"))
            assertEquals(0, count("SELECT COUNT(*) FROM colota_blocks WHERE state = 0 OR bytes IS NOT NULL"))

            assertEquals(Answer.Ok(Unit), sync.sync(server.api) { (day + 1) * 86_400L + 3_600 })
            assertEquals(listOf(DAY), withoutSummaries(server.blocks).map { headerOf(it).kind }.drop(1))
            assertEquals(listOf(DAY, SUMMARY), rows("SELECT kind FROM colota_blocks ORDER BY kind"))
            assertEquals(1, count("SELECT COUNT(*) FROM colota_days WHERE sealed_key IS NOT NULL"))
        }

    @Test
    fun `a new key's copies go in the same request as the block that needs them`() = bounded {
        save(100)
        sync.sync(server.api) { noon }
        val (copies, blocks) = server.batches.single()
        assertEquals(2 to 1, copies.size to blocks.size)
    }

    @Test
    fun `without an answer the same bytes go again, so the server never gets two blocks for one point`() = bounded {
        save(100)
        server.status = 503
        assertEquals(Answer.Retry(503), sync.sync(server.api) { noon })
        server.status = 200
        save(200)
        assertEquals(Answer.Ok(Unit), sync.sync(server.api) { noon })

        assertArrayEquals(server.blocks[0], server.blocks[1])
        assertEquals(2 to 2, headerOf(server.blocks[2]).let { it.first to it.last })
    }

    @Test
    fun `a rate limit ends the pass and keeps everything for the next one`() = bounded {
        save(100)
        server.status = 429
        assertEquals(Answer.RateLimited(120), sync.sync(server.api) { noon })
        assertEquals(1, pendingBlocks().size)
        assertEquals(2, count("SELECT COUNT(*) FROM colota_key_copies"))
    }

    @Test
    fun `a bulk delete on a paired phone keeps every point the server doesn't hold yet`() = bounded {
        val held = save(100)
        save(100 - 86_400L)
        save(lastSecondOf1999 - day * 86_400L)
        server.result = { block, bytes -> if (block && headerOf(bytes).day == day) "invalid" else "stored" }
        sync.sync(server.api) { noon }
        save(200 - 86_400L)
        db.addToQueue(held, "{}")

        assertEquals(DatabaseHelper.NotBackedUp(points = 2, days = 2), db.countNotBackedUp(Long.MAX_VALUE))
        assertEquals(DatabaseHelper.NotBackedUp(points = 1, days = 1), db.countNotBackedUp(day * 86_400L))
        assertEquals(2, db.countOlderThan(0).total)
        assertEquals(0, db.countUnsentOlderThan(0))
        assertEquals(2, db.deleteOlderThan(0))
        assertEquals(0, db.clearAllLocations())
        assertEquals(listOf(day * 86_400L + 200 - 86_400L, day * 86_400L + 100), timestamps())
        assertEquals(1, db.getQueuedCount())
    }

    @Test
    fun `points taken from the account's history are never sealed and don't count in the day's upload numbers`() {
        takeFromHistory(save(50))
        save(100)

        assertEquals(1, sync.seal(noon))

        val points = open(pendingBlocks().single())
        assertEquals(listOf(100 to 1), points.map { it.time to it.upload })
    }

    @Test
    fun `a day of only history points is never planned, so nothing is sealed for it`() {
        takeFromHistory(save(50))
        assertEquals(0, sync.seal(noon))
        assertEquals(0L, DatabaseUtils.queryNumEntries(db.readableDatabase, ColotaTables.DAYS))
    }

    @Test
    fun `history points are on the server, so a bulk delete may take them until an edit the server can't take yet`() {
        val taken = takeFromHistory(save(50))
        save(100)
        sync.seal(noon)
        storeAll()
        sync.seal(noon)
        assertEquals(DatabaseHelper.NotBackedUp(points = 0, days = 0), db.countNotBackedUp(Long.MAX_VALUE))

        db.updateLocationNote(taken, "Lunch")

        assertEquals(DatabaseHelper.NotBackedUp(points = 1, days = 1), db.countNotBackedUp(Long.MAX_VALUE))
        assertEquals(0, sync.seal(noon))
    }

    @Test
    fun `a note edited after its point was sealed reaches the server in a day block and keeps the day until then`() {
        val id = save(100)
        sync.seal(noon)
        storeAll()
        sync.seal(noon)
        assertEquals(DatabaseHelper.NotBackedUp(points = 0, days = 0), db.countNotBackedUp(Long.MAX_VALUE))

        db.updateLocationNote(id, "Lunch")
        assertEquals(DatabaseHelper.NotBackedUp(points = 1, days = 1), db.countNotBackedUp(Long.MAX_VALUE))
        assertEquals(1, sync.seal(noon))
        val block = pendingBlocks().single()
        assertEquals(DAY, ColotaObjects.openBlock(block, b64(card.sign)) { dayKey(it) }!!.first.kind)
        assertEquals(listOf("Lunch"), open(block).map { it.note })
        assertEquals(DatabaseHelper.NotBackedUp(points = 1, days = 1), db.countNotBackedUp(Long.MAX_VALUE))

        storeAll()
        assertEquals(0, sync.seal(noon))
        assertEquals(DatabaseHelper.NotBackedUp(points = 0, days = 0), db.countNotBackedUp(Long.MAX_VALUE))
    }

    @Test
    fun `an edited day whose block lost a point can't be replaced, so it stays out of every bulk delete`() {
        val id = save(100)
        val lost = save(200)
        sync.seal(noon)
        storeAll()
        db.deleteLocations(listOf(lost))
        db.updateLocationNote(id, "Lunch")

        assertEquals(0, sync.seal(noon))
        assertEquals(DatabaseHelper.NotBackedUp(points = 1, days = 1), db.countNotBackedUp(Long.MAX_VALUE))
    }

    @Test
    fun `a note saved while a pass seals its point for the first time is sealed by the next pass, not lost`() {
        val id = save(100)
        editDuringNextSeal(id, "Lunch")
        sync.seal(noon)
        assertEquals(listOf(null), open(pendingBlocks().single()).map { it.note })

        storeAll()
        assertEquals(1, sync.seal(noon))
        assertEquals(listOf("Lunch"), open(pendingBlocks().single()).map { it.note })
    }

    @Test
    fun `a note edited while a pass seals the day is sealed by the next pass, not lost`() {
        val id = save(100)
        sync.seal(noon)
        storeAll()
        db.updateLocationNote(id, "Lunch")
        editDuringNextSeal(id, "Dinner")
        sync.seal(noon)
        assertEquals(listOf("Lunch"), open(pendingBlocks().single()).map { it.note })
        // Planned again even if no stored block marked the day, as when a pass seals nothing while the edit lands.
        assertEquals(1, count("SELECT dirty FROM colota_days WHERE day = $day"))

        storeAll()
        assertEquals(1, sync.seal(noon))
        assertEquals(listOf("Dinner"), open(pendingBlocks().single()).map { it.note })
    }

    @Test
    fun `a day the last pass saw but had no room to seal stays out of a bulk delete`() {
        save(100)
        save(100 - 86_400L)
        ColotaSync(db, colotaKeys, maxPendingBytes = 1).seal(noon)

        assertEquals(DatabaseHelper.NotBackedUp(points = 2, days = 2), db.countNotBackedUp(Long.MAX_VALUE))
    }

    @Test
    fun `a refused block holds its day, which seals and sends nothing more while other days go on`() = bounded {
        save(100)
        save(100 - 86_400L)
        server.result = { block, bytes -> if (block && headerOf(bytes).day == day) "invalid" else "stored" }
        sync.sync(server.api) { noon }
        val sent = server.blocks.size

        save(200)
        save(200 - 86_400L)
        sync.sync(server.api) { noon }
        assertEquals(listOf(day - 1), withoutSummaries(server.blocks.drop(sent)).map { headerOf(it).day })
        assertEquals(1, count("SELECT COUNT(*) FROM colota_days WHERE day = $day AND refused = 'invalid'"))
        assertEquals(1, pendingBlocks().size)
    }

    @Test
    fun `a full server gets the same bytes again a day later, and a stored retry frees the day`() = bounded {
        save(100)
        server.result = { block, _ -> if (block) "over_quota" else "stored" }
        sync.sync(server.api) { noon }
        val refused = server.blocks.single()

        sync.sync(server.api) { noon + 3_600 }
        assertEquals(1, server.blocks.size)

        server.result = { _, _ -> "stored" }
        sync.sync(server.api) { noon + 86_400 }
        assertArrayEquals(refused, server.blocks[1])
        assertEquals(0, count("SELECT COUNT(*) FROM colota_days WHERE refused IS NOT NULL"))
    }

    @Test
    fun `the last upload moves only when the server stored or already held a block, not for its key copies`() = bounded {
        save(100)
        server.result = { block, _ -> if (block) "over_quota" else "stored" }
        sync.sync(server.api) { noon }
        assertNull(sync.status()!!.uploadedAt)

        server.result = { block, _ -> if (block) "already_stored" else "stored" }
        sync.sync(server.api) { noon + 86_400 }
        assertEquals(noon + 86_400, sync.status()!!.uploadedAt)
    }

    @Test
    fun `refusals other than a full server or a clock far off wait for release, since the same bytes can't help`() =
        bounded {
            val waiting = listOf("invalid", "too_big", "overlap", "deleted")
            waiting.indices.forEach { save(100 - it * 86_400L) }
            server.result = { block, bytes -> if (block) waiting[day - headerOf(bytes).day] else "stored" }
            sync.sync(server.api) { noon }
            sync.sync(server.api) { noon + 2 * 86_400 }
            val sent = server.blocks.size
            assertEquals(4, withoutSummaries(server.blocks).size)
            assertEquals(waiting, refusals())

            server.result = { _, _ -> "stored" }
            sync.release()
            sync.sync(server.api) { noon + 2 * 86_400 }
            for (i in 0 until sent) assertArrayEquals(server.blocks[i], server.blocks[i + sent])
            assertEquals(0, count("SELECT COUNT(*) FROM colota_days WHERE refused IS NOT NULL"))
        }

    @Test
    fun `held blocks count as waiting, so a full account doesn't seal its whole history to keep here`() = bounded {
        val oneBlockAtATime = ColotaSync(db, colotaKeys, maxPendingBytes = 1)
        save(100)
        save(100 - 86_400L)
        server.result = { block, _ -> if (block) "over_quota" else "stored" }
        oneBlockAtATime.sync(server.api) { noon }
        oneBlockAtATime.sync(server.api) { noon }

        assertEquals(listOf(day), server.blocks.map { headerOf(it).day })
        assertEquals(1, count("SELECT COUNT(*) FROM colota_blocks"))
    }

    @Test
    fun `a held day seals nothing even with no block waiting, so a pass doesn't read its points for nothing`() =
        bounded {
            save(100)
            sync.sync(server.api) { noon }
            db.writableDatabase.execSQL("UPDATE colota_days SET refused = 'conflict', refused_at = 0")
            save(200)
            assertEquals(0, sync.seal(noon))
        }

    @Test
    fun `a block the server keeps missing copies for gets them once more a pass, then holds its day`() = bounded {
        save(100)
        server.result = { block, _ -> if (block) "missing_key_copy" else "stored" }
        assertEquals(Answer.Ok(Unit), sync.sync(server.api) { noon })
        assertEquals(listOf(2 to 1, 2 to 1), server.batches.map { it.first.size to it.second.size })
        assertEquals(1, pendingBlocks().size)
        assertEquals(listOf("missing_key_copy"), refusals())
    }

    @Test
    fun `a block whose key the server lost to a delete gets new copies of that key and is stored`() = bounded {
        save(100)
        sync.sync(server.api) { noon }
        val key = headerOf(server.blocks.single()).key
        var copiesAgain = false
        server.result = { block, _ ->
            if (!block) copiesAgain = true
            if (block && !copiesAgain) "missing_key_copy" else "stored"
        }
        save(200)

        assertEquals(Answer.Ok(Unit), sync.sync(server.api) { noon })

        val resent = server.batches.last().first.map(::copyHeaderOf)
        assertEquals(listOf(key to day, key to day), resent.map { it.key to it.day })
        assertEquals(key, headerOf(server.blocks.last()).key)
        assertEquals(0, pendingBlocks().size)
        assertEquals(emptyList<String>(), refusals())
    }

    @Test
    fun `the days of one UTC month share one key and its two copies, and the next month draws its own`() {
        for (offset in listOf(-2 * 86_400L, -86_400L, 100L, 86_400L)) save(100 + offset)

        assertEquals(4, sync.seal(noon))

        val keys = pendingBlocks().map(::headerOf).associate { it.day to it.key }
        assertEquals(1, keys.filterKeys { it < day + 1 }.values.distinct().size)
        assertNotEquals(keys[day], keys[day + 1])
        assertEquals(4, keyCopies().size)
        val copyDays = rows("SELECT DISTINCT day FROM colota_key_copies ORDER BY day").map { it.toInt() }
        assertEquals(listOf(day, day + 1), copyDays)
    }

    @Test
    fun `a request whose every item is refused doesn't end the pass, so the days after it still go`() = bounded {
        for (past in 0..100) save(100 - past * 86_400L)
        server.result = { block, bytes ->
            val itemDay = if (block) headerOf(bytes).day else copyHeaderOf(bytes).day
            if (itemDay > day - 100) "over_quota" else "stored"
        }
        sync.sync(server.api) { noon }

        assertEquals(day - 100, headerOf(server.blocks.last()).day)
        val stored = rows("SELECT DISTINCT day FROM colota_blocks WHERE state = 1").map { it.toInt() }
        assertEquals(listOf(day - 100), stored)
    }

    @Test
    fun `no request carries more than the server takes, and every day still arrives`() = bounded {
        for (past in 0..100) save(100 - past * 86_400L)
        sync.sync(server.api) { noon }

        assertTrue(server.batches.all { (copies, blocks) -> copies.size <= 200 && blocks.size <= 100 })
        assertEquals(101, server.blocks.map { headerOf(it).day }.distinct().size)
        assertEquals(0, count("SELECT COUNT(*) FROM colota_blocks WHERE state = 0"))
    }

    @Test
    fun `a request the server refuses as a whole holds no day, and the same bytes go once it takes them`() = bounded {
        save(100)
        server.status = 413
        assertEquals(Answer.Refused(413), sync.sync(server.api) { noon })
        assertEquals(0, count("SELECT COUNT(*) FROM colota_days WHERE refused IS NOT NULL"))

        server.status = 200
        assertEquals(Answer.Ok(Unit), sync.sync(server.api) { noon })
        assertArrayEquals(server.blocks[0], server.blocks[1])
    }

    @Test
    fun `no request is bigger than the server takes as Android writes it, and every block still arrives`() = bounded {
        for (past in 0..4) save(100 - past * 86_400L)
        sync.seal(noon)
        val copies = db.readableDatabase.rawQuery("SELECT bytes FROM colota_key_copies", null).use {
            buildList { while (it.moveToNext()) add(it.getBlob(0)) }
        }
        val sealed = pendingBlocks(summaries = true)
        val limit = 1024 + copies.sumOf { androidChars(it) } + 2 * sealed.maxOf { androidChars(it) }
        ColotaSync(db, colotaKeys, maxBodyBytes = limit).sync(server.api) { noon }

        assertTrue(server.bodySizes.all { it <= limit })
        assertTrue(server.batches.size >= 2)
        assertEquals(sealed.size, server.blocks.size)
    }

    @Test
    fun `two passes at once send each block once`() {
        save(100)
        server.delayMs = 300
        bounded { repeat(2) { launch { sync.sync(server.api) { noon } } } }
        assertEquals(1, server.blocks.size)
    }

    @Test
    fun `a restore waits for a pass mid-upload and its answer is not applied`() = bounded {
        save(100)
        server.delayMs = 500
        val pass = async { runCatching { sync.sync(server.api) { noon } } }
        while (server.batches.isEmpty()) delay(10)

        DatabaseHelper.setRestoreInProgress(true)
        try {
            ColotaSync.awaitIdle()
        } finally {
            DatabaseHelper.setRestoreInProgress(false)
        }

        assertTrue(pass.await().exceptionOrNull() is IllegalStateException)
        assertEquals(1, pendingBlocks().size)
    }

    @Test
    fun `a restore waits for a pass that seals outside a sync, and can give up on it`() = bounded {
        save(100)
        val inPass = CountDownLatch(1)
        val finish = CountDownLatch(1)
        keystore.onKey = { inPass.countDown(); finish.await(5, TimeUnit.SECONDS) }
        val sealing = thread { sync.seal(noon) }
        inPass.await()

        assertNull(withTimeoutOrNull(200) { ColotaSync.awaitIdle() })
        keystore.onKey = null
        finish.countDown()
        sealing.join()
        ColotaSync.awaitIdle()
    }

    /** Fails a pass that never ends instead of hanging the build. */
    private fun bounded(test: suspend CoroutineScope.() -> Unit) = runBlocking { withTimeout(30_000) { test() } }

    /** An item's share of the body as Android's JSON writes it: base64 with `\/` for `/`, quotes and a comma. */
    private fun androidChars(bytes: ByteArray) = base64(bytes).let { it.length + it.count { c -> c == '/' } + 3 }

    private val signSeed = Random(1).nextBytes(32)
    private val kemPrivate = Random(2).nextBytes(32)
    private val recoveryPrivate = Random(3).nextBytes(32)
    private val card = Card(
        account = base64(Random(4).nextBytes(16)), device = base64(Random(5).nextBytes(16)), generation = 1,
        root = base64(Random(6).nextBytes(32)), recovery = readerPublic(recoveryPrivate),
        kem = PhoneKeys(kemPrivate, signSeed).kemPublic(), sign = PhoneKeys(kemPrivate, signSeed).signPublic()
    )
    private val cardBytes = card.signed(Random(6).nextBytes(32))

    /** Saves a point [offset] seconds after the start of [day]. */
    private fun save(
        offset: Long,
        lat: Double = 48.0,
        speed: Double? = 1.0,
        bearing: Double? = 90.0,
        accuracy: Double? = 5.0,
        battery: Int? = 50,
        batteryStatus: Int? = 1
    ) = db.saveLocation(
        latitude = lat, longitude = 11.5, accuracy = accuracy, altitude = 520, speed = speed, bearing = bearing,
        battery = battery, battery_status = batteryStatus, timestamp = day * 86_400L + offset
    )

    /** Edits the note once, after the next pass read the day and before it saves its block, as a screen can. */
    private fun editDuringNextSeal(id: Long, note: String) = db.writableDatabase.execSQL(
        "CREATE TEMP TRIGGER edit_during_seal BEFORE INSERT ON colota_blocks " +
            "WHEN (SELECT note FROM locations WHERE id = $id) IS NOT '$note' BEGIN " +
            "UPDATE locations SET note = '$note' WHERE id = $id; ${ColotaTables.MARK_EDITED.replace("?", "$id")}; END"
    )

    /** Marks [id] as a point this phone took from the account's history. */
    private fun takeFromHistory(id: Long) = id.also {
        db.writableDatabase.execSQL("INSERT INTO colota_history (id) VALUES (?)", arrayOf(it))
    }

    /** What the upload pass does once the server holds a block. */
    private fun storeAll() = db.writableDatabase.run {
        execSQL("UPDATE colota_blocks SET state = 1")
        execSQL("UPDATE colota_days SET dirty = 1")
    }

    /** The blocks not sent yet, with [summaries] also the summaries. */
    private fun pendingBlocks(summaries: Boolean = false): List<ByteArray> =
        db.readableDatabase.rawQuery(
            "SELECT bytes FROM colota_blocks WHERE state = 0" + if (summaries) "" else " AND kind != 'summary'",
            null
        ).use {
            buildList { while (it.moveToNext()) add(it.getBlob(0)) }
        }

    private fun withoutSummaries(blocks: List<ByteArray>) = blocks.filter { headerOf(it).kind != SUMMARY }

    private fun pendingSummaries() = pendingBlocks(summaries = true).filter { headerOf(it).kind == SUMMARY }

    /** A summary's header and how many points each of its points stands for. */
    private fun openSummary(block: ByteArray): Pair<BlockHeader, IntArray> {
        val (header, plaintext) = ColotaObjects.openBlock(block, b64(card.sign)) { dayKey(it) }!!
        return header to BlockPoints.decodeColumns(BlockPoints.unpack(plaintext), 2).second[0]
    }

    /** (reader, key ID) of every key copy. */
    private fun keyCopies(): List<Pair<String, String>> =
        db.readableDatabase.rawQuery("SELECT reader, key_id FROM colota_key_copies", null).use {
            buildList { while (it.moveToNext()) add(it.getString(0) to it.getString(1)) }
        }

    /** The day key as the phone's `kem` copy gives it, the way a reader gets it from the server. */
    private fun dayKey(id: String): ByteArray? =
        db.readableDatabase.rawQuery(
            "SELECT bytes FROM colota_key_copies WHERE key_id = ? AND reader = ?", arrayOf(id, card.kem)
        ).use {
            if (!it.moveToFirst()) return null
            ColotaObjects.openKeyCopy(it.getBlob(0), b64(card.sign), kemPrivate)!!.second
        }

    private fun open(block: ByteArray): List<BlockPoint> {
        val (_, plaintext) = ColotaObjects.openBlock(block, b64(card.sign)) { dayKey(it) }!!
        return BlockPoints.decode(BlockPoints.unpack(plaintext))
    }

    /**
     * Plays `POST /v1/account`, answering [registerStatus], and `POST /v1/batches`: answers each item with [result] and
     * keeps every request, answered or not, with its size as Android's JSON would write it.
     */
    private class FakeServer : AutoCloseable {
        val registered: MutableList<ByteArray> = Collections.synchronizedList(mutableListOf())
        @Volatile var registerStatus = 201
        val batches: MutableList<Pair<List<ByteArray>, List<ByteArray>>> = Collections.synchronizedList(mutableListOf())
        val bodySizes: MutableList<Int> = Collections.synchronizedList(mutableListOf())
        val blocks get() = batches.flatMap { it.second }
        @Volatile var status = 200
        @Volatile var delayMs = 0L
        @Volatile var result: (block: Boolean, bytes: ByteArray) -> String = { _, _ -> "stored" }
        private val server = LocalServer(::answer)
        val api = server.api

        private fun answer(request: LocalServer.Request): String {
            val body = request.body
            val json = JSONObject(String(body))
            if (request.target == "/v1/account") {
                registered += b64(json.getString("card"))
                return LocalServer.reply(registerStatus, "{}", if (registerStatus >= 400) LocalServer.PROBLEM else "")
            }
            val copies = json.getJSONArray("keyCopies").let { a -> List(a.length()) { b64(a.getString(it)) } }
            val blocks = json.getJSONArray("blocks").let { a -> List(a.length()) { b64(a.getString(it)) } }
            batches += copies to blocks
            bodySizes += body.size + body.count { it == '/'.code.toByte() }
            Thread.sleep(delayMs)
            if (status in 400..499 && status != 429) return LocalServer.reply(status, "{}", LocalServer.PROBLEM)
            if (status != 200) return LocalServer.reply(status, headers = "Retry-After: 120\r\n")
            fun results(items: List<ByteArray>, block: Boolean) = JSONArray(items.map {
                JSONObject().put("hash", ColotaObjects.hash(it)).put("result", result(block, it))
            })
            val answer = JSONObject().put("keyCopies", results(copies, false)).put("blocks", results(blocks, true))
            return LocalServer.reply(200, answer.toString())
        }

        override fun close() = server.close()

        private fun b64(text: String) = Base64.getDecoder().decode(text)
    }

    /** The block's header as the server reads it, without its key. */
    private fun headerOf(block: ByteArray) = BlockHeader.fromJson(firstPart(block))!!

    private fun copyHeaderOf(copy: ByteArray) = KeyCopyHeader.fromJson(firstPart(copy))!!

    private fun firstPart(signed: ByteArray) = Signed.unframe(Signed.unframe(signed, 2)!![0], 3)!![0]

    /** Each held day's result, newest day first. */
    private fun refusals(): List<String> = db.readableDatabase
        .rawQuery("SELECT refused FROM colota_days WHERE refused IS NOT NULL ORDER BY day DESC", null)
        .use { buildList { while (it.moveToNext()) add(it.getString(0)) } }

    /** Every saved point's time, oldest first. */
    private fun timestamps(): List<Long> = db.readableDatabase
        .rawQuery("SELECT timestamp FROM locations ORDER BY timestamp", null)
        .use { buildList { while (it.moveToNext()) add(it.getLong(0)) } }

    /** A copy of a day key the phone read in a takeover, waiting in the outbox. */
    private fun oldCopy(keyId: String, day: Int) = keyId.toByteArray().also {
        db.writableDatabase.execSQL(
            "INSERT INTO colota_key_copies (key_id, reader, day, bytes) VALUES (?, 'kem', ?, ?)",
            arrayOf(keyId, day, it)
        )
    }

    private fun rows(sql: String): List<String> =
        db.readableDatabase.rawQuery(sql, null).use { buildList { while (it.moveToNext()) add(it.getString(0)) } }

    private fun count(sql: String) = db.readableDatabase.rawQuery(sql, null).use { it.moveToFirst(); it.getInt(0) }

    private fun resetSingleton() {
        DatabaseHelper::class.java.getDeclaredField("INSTANCE").apply { isAccessible = true }.set(null, null)
        ApplicationProvider.getApplicationContext<Context>().deleteDatabase(DatabaseHelper.DATABASE_NAME)
    }

    private fun readerPublic(seed: ByteArray) = base64(ColotaObjects.readerPublic(seed))

    private fun base64(bytes: ByteArray) = Base64.getEncoder().encodeToString(bytes)

    private fun b64(text: String) = Base64.getDecoder().decode(text)
}
