package com.Colota.sync.colota

import android.content.ContentValues
import android.content.Context
import android.security.keystore.UserNotAuthenticatedException
import androidx.test.core.app.ApplicationProvider
import com.Colota.data.DatabaseHelper
import com.Colota.util.SecureStorageHelper
import com.Colota.util.SecureStorageHelper.Companion.KEY_COLOTA_DEVICE_TOKEN
import com.Colota.util.SecureStorageHelper.Companion.KEY_COLOTA_SERVER_URL
import io.mockk.coEvery
import io.mockk.coVerify
import io.mockk.every
import io.mockk.mockk
import kotlinx.coroutines.runBlocking
import org.bouncycastle.crypto.params.Ed25519PrivateKeyParameters
import org.junit.After
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import java.io.File
import java.util.Base64
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import kotlin.random.Random

/** The server is played by a mock; every card, copy, block and adoption in it is really signed and sealed. */
@RunWith(RobolectricTestRunner::class)
class ColotaRestoreTest {

    private class FakeKeystore : ColotaKeys.Keystore {
        val keys = mutableMapOf<String, SecretKey>()
        var unlocked = true

        override fun key(alias: String): SecretKey? {
            if (alias == ColotaKeys.ACCOUNT_ALIAS && !unlocked) throw UserNotAuthenticatedException()
            return keys[alias]
        }

        override fun create(alias: String, needsUnlock: Boolean): SecretKey {
            if (needsUnlock && !unlocked) throw UserNotAuthenticatedException()
            return KeyGenerator.getInstance("AES").apply { init(256) }.generateKey().also { keys[alias] = it }
        }

        override fun delete(alias: String) {
            keys.remove(alias)
        }
    }

    /** A phone that recorded to the account as [generation], signed in by the root key of [rootSeed]. */
    private inner class Phone(val generation: Int, seed: Int, rootSeed: ByteArray = this.rootSeed) {
        val keys = PhoneKeys(Random(seed).nextBytes(32), Random(seed + 1).nextBytes(32))
        val card = Card(
            account, base64(Random(seed + 2).nextBytes(16)), generation,
            base64(Ed25519PrivateKeyParameters(rootSeed, 0).generatePublicKey().encoded),
            base64(ColotaObjects.readerPublic(RecoveryWords.recoverySeed(entropy))), keys.kemPublic(), keys.signPublic()
        )
        val bytes = card.signed(rootSeed)

        /** A block of [day] under a new day key, with the recovery copy the server sends a phone holding the words. */
        fun block(day: Int, first: Int): Pair<StoredBlock, ByteArray> {
            val key = ColotaObjects.newDayKey()
            val series = ColotaObjects.newSeries()
            val header = BlockHeader(
                account, card.device, generation, series, day, first, first + 60, BlockHeader.SYNC, key.id, emptyList(),
                day * 86_400L
            )
            val block = ColotaObjects.sealBlock(header, ByteArray(16), key.bytes, keys.sign)
            val reader = ColotaObjects.readerPublic(RecoveryWords.recoverySeed(entropy))
            val copy = ColotaObjects.sealKeyCopy(
                KeyCopyHeader(account, card.device, generation, key.id, day, ColotaObjects.readerId(reader)),
                reader, key.bytes, keys.sign
            )
            return StoredBlock(ColotaObjects.hash(block), generation, series, first, first + 60, key.id, block) to copy
        }
    }

    private val entropy = Random(1).nextBytes(32)
    private val rootSeed = RecoveryWords.rootSeed(entropy)
    private val account = base64(Random(2).nextBytes(16))
    private val day = 20787

    private val keystore = FakeKeystore()
    private val keys = ColotaKeys(
        ApplicationProvider.getApplicationContext<Context>()
            .getSharedPreferences("colota_restore_test", Context.MODE_PRIVATE),
        keystore
    )
    private val stored =
        mutableMapOf(KEY_COLOTA_SERVER_URL to "https://colota.example", KEY_COLOTA_DEVICE_TOKEN to "token")
    private val storage = mockk<SecureStorageHelper> {
        every { getString(any(), any()) } answers { stored[firstArg()] ?: secondArg() }
    }
    private val api = mockk<ColotaApi>()
    private lateinit var db: DatabaseHelper
    private lateinit var sync: ColotaSync
    private lateinit var restore: ColotaRestore
    private val grants = mutableListOf<ByteArray>()
    private val switches = mutableListOf<Pair<ByteArray, List<ByteArray>>>()

    @Before
    fun setUp() {
        resetSingleton()
        db = DatabaseHelper.getInstance(ApplicationProvider.getApplicationContext())
        sync = ColotaSync(db, keys)
        restore = ColotaRestore(storage, keys, sync, { _, _ -> api }, now = { 1_800_000_000L })
        coEvery { api.device() } returns Answer.Ok(DeviceInfo("device-row", "Pixel", account))
        coEvery { api.allowReading(any()) } answers { grants += firstArg<ByteArray>(); Answer.Ok(Unit) }
        coEvery { api.switchPhone(any(), any()) } answers {
            switches += firstArg<ByteArray>() to secondArg<List<ByteArray>>()
            Answer.Ok(Unit)
        }
    }

    @After
    fun tearDown() {
        db.close()
        resetSingleton()
    }

    @Test
    fun `the words take over the account with a card of the next generation that only this phone can sign for`() =
        runBlocking {
            val old = Phone(1, 10)
            val (first, firstCopy) = old.block(day, 0)
            val (second, secondCopy) = old.block(day, 3600)
            serve(listOf(old), StoredDay(day, listOf(first, second), listOf(firstCopy, secondCopy), null))

            assertEquals(Answer.Ok(Unit), restore.restore(entropy))

            val root = Ed25519PrivateKeyParameters(rootSeed, 0).generatePublicKey().encoded
            val (json) = Signed.verify(root, "colota/read/v1", grants.single(), 1)!!
            assertEquals("""{"v":1,"account":"$account","device":"device-row","until":1800001800}""", String(json))
            val (cardBytes, adoptions) = switches.single()
            val card = Card.verify(cardBytes, root)!!
            val phone = keys.phone()!!
            val expected = Card(
                account, card.device, 2, old.card.root, old.card.recovery, phone.kemPublic(), phone.signPublic()
            )
            assertEquals(expected, card)
            val adopted = ColotaObjects.adoptedBlocks(adoptions.single(), card, day)
            assertEquals(listOf(first.hash, second.hash).sorted(), adopted)
            assertArrayEquals(entropy, keys.words())
            assertNull(sync.pendingSwitch())
            assertTrue(sync.started())
        }

    @Test
    fun `an account without blocks is taken over with no adoptions`() = runBlocking {
        serve(listOf(Phone(1, 10)))

        assertEquals(Answer.Ok(Unit), restore.restore(entropy))

        assertEquals(emptyList<ByteArray>(), switches.single().second)
    }

    @Test
    fun `a card not signed by the words' root key stops the restore, since the server could hand out its own keys`() {
        serve(listOf(Phone(1, 10, rootSeed = Random(99).nextBytes(32))))

        assertThrows(HistoryMismatch::class.java) { runBlocking { restore.restore(entropy) } }

        assertEquals(emptyList<Pair<ByteArray, List<ByteArray>>>(), switches)
        assertNull(sync.pendingSwitch())
    }

    @Test
    fun `cards of another account than the device answer named stop the restore, so the words never sign for it`() {
        coEvery { api.device() } returns Answer.Ok(DeviceInfo("device-row", "Pixel", base64(Random(7).nextBytes(16))))
        serve(listOf(Phone(1, 10)))

        assertThrows(HistoryMismatch::class.java) { runBlocking { restore.restore(entropy) } }
        assertEquals(emptyList<Pair<ByteArray, List<ByteArray>>>(), switches)
    }

    @Test
    fun `a block of an earlier phone that the current one didn't adopt stops the restore, as a replaced one would`() {
        val earlier = Phone(1, 10)
        val current = Phone(2, 20)
        val (kept, keptCopy) = earlier.block(day, 0)
        val (replaced, replacedCopy) = earlier.block(day, 3600)
        val adoption = ColotaObjects.adoption(current.card, day, listOf(kept.hash), current.keys.sign)
        val stored = StoredDay(day, listOf(kept, replaced), listOf(keptCopy, replacedCopy), adoption)
        serve(listOf(earlier, current), stored)

        assertThrows(HistoryMismatch::class.java) { runBlocking { restore.restore(entropy) } }
        assertEquals(emptyList<Pair<ByteArray, List<ByteArray>>>(), switches)
    }

    @Test
    fun `an earlier phone's block the current phone adopted is taken over by the third card`() = runBlocking {
        val earlier = Phone(1, 10)
        val current = Phone(2, 20)
        val (adopted, adoptedCopy) = earlier.block(day, 0)
        val (own, ownCopy) = current.block(day, 3600)
        val adoption = ColotaObjects.adoption(current.card, day, listOf(adopted.hash), current.keys.sign)
        serve(listOf(earlier, current), StoredDay(day, listOf(adopted, own), listOf(adoptedCopy, ownCopy), adoption))

        assertEquals(Answer.Ok(Unit), restore.restore(entropy))

        val card = Card.verify(switches.single().first, Base64.getDecoder().decode(current.card.root))!!
        assertEquals(3, card.generation)
        val listed = ColotaObjects.adoptedBlocks(switches.single().second.single(), card, day)
        assertEquals(listOf(adopted.hash, own.hash).sorted(), listed)
    }

    @Test
    fun `a listing that differs from the signed block stops the restore, since the adoptions vouch for it`() {
        val old = Phone(1, 10)
        val (block, copy) = old.block(day, 0)
        val listed = StoredBlock(block.hash, 1, block.series, 0, 999, block.key, block.block)
        serve(listOf(old), StoredDay(day, listOf(listed), listOf(copy), null))

        assertThrows(HistoryMismatch::class.java) { runBlocking { restore.restore(entropy) } }
    }

    @Test
    fun `a day holding only key copies is not adopted, since the server refuses an adoption of no blocks`() =
        runBlocking {
            val old = Phone(1, 10)
            val (block, copy) = old.block(day, 0)
            val (_, unsentCopy) = old.block(day + 1, 0)
            val unsent = StoredDay(day + 1, emptyList(), listOf(unsentCopy), null)
            serve(listOf(old), StoredDay(day, listOf(block), listOf(copy), null), unsent)

            assertEquals(Answer.Ok(Unit), restore.restore(entropy))

            val card = Card.verify(switches.single().first, Base64.getDecoder().decode(old.card.root))!!
            val adoptions = switches.single().second
            assertEquals(listOf(listOf(block.hash)), adoptions.map { ColotaObjects.adoptedBlocks(it, card, day) })
        }

    @Test
    fun `every page of the history is read and adopted, not only the first`() = runBlocking {
        val old = Phone(1, 10)
        val (first, firstCopy) = old.block(day, 0)
        val (later, laterCopy) = old.block(day + 5, 0)
        val firstDay = StoredDay(day, listOf(first), listOf(firstCopy), null)
        val laterDay = StoredDay(day + 5, listOf(later), listOf(laterCopy), null)
        serve(listOf(old), firstDay, laterDay)
        val pageOne = DaysPage(listOf(firstDay), day + 1)
        val pageTwo = DaysPage(listOf(laterDay), null)
        coEvery { api.days(day, day + 5, true) } returns Answer.Ok(pageOne)
        coEvery { api.days(day + 1, day + 5, true) } returns Answer.Ok(pageTwo)

        assertEquals(Answer.Ok(Unit), restore.restore(entropy))

        assertEquals(2, switches.single().second.size)
    }

    @Test
    fun `registering a card the sync state doesn't hold throws, so a lost race can't leave sync waiting quietly`() {
        val own = Phone(2, 30)
        sync.startSwitch(own.card, own.bytes, sync.floor())

        assertThrows(IllegalStateException::class.java) { sync.registered(Phone(2, 40).bytes) }
        assertArrayEquals(own.bytes, sync.pendingSwitch()!!.second)
    }

    @Test
    fun `a read grant that runs out during the history is asked for again`() = runBlocking {
        val old = Phone(1, 10)
        val (block, copy) = old.block(day, 0)
        serve(listOf(old), StoredDay(day, listOf(block), listOf(copy), null))
        val page = DaysPage(listOf(StoredDay(day, listOf(block), listOf(copy), null)), null)
        coEvery { api.days(day, day, true) } returnsMany listOf(Answer.Refused(403), Answer.Ok(page))

        assertEquals(Answer.Ok(Unit), restore.restore(entropy))

        assertEquals(2, grants.size)
    }

    @Test
    fun `a changing history gives up with 409 after sending the same card each time, while sync sends nothing`() =
        runBlocking {
            serve(listOf(Phone(1, 10)))
            coEvery { api.switchPhone(any(), any()) } answers {
                switches += firstArg<ByteArray>() to secondArg<List<ByteArray>>()
                Answer.Refused(409)
            }

            assertEquals(Answer.Refused(409), restore.restore(entropy))

            assertEquals(ColotaRestore.SWITCH_ATTEMPTS, switches.size)
            assertTrue(switches.all { it.first.contentEquals(switches[0].first) })
            assertArrayEquals(switches.last().first, sync.pendingSwitch()!!.second)
            val uploads = mockk<ColotaApi>()
            assertEquals(Answer.Ok(Unit), sync.sync(uploads))
            coVerify(exactly = 0) { uploads.register(any()) }
            coVerify(exactly = 0) { uploads.upload(any(), any()) }
        }

    @Test
    fun `a switch whose answer got lost is finished by the next restore without sending it again`() = runBlocking {
        val old = Phone(1, 10)
        serve(listOf(old))
        coEvery { api.switchPhone(any(), any()) } answers {
            switches += firstArg<ByteArray>() to secondArg<List<ByteArray>>()
            Answer.Retry(0)
        }
        assertEquals(Answer.Retry(0), restore.restore(entropy))
        val sent = sync.pendingSwitch()!!.second
        coEvery { api.account() } returns Answer.Ok(AccountInfo(account, 2, listOf(old.bytes, sent), null, null))

        assertEquals(Answer.Ok(Unit), restore.restore(entropy))

        assertEquals(1, switches.size)
        assertNull(sync.pendingSwitch())
    }

    @Test
    fun `a card left behind after another phone switched first is replaced by one of the generation after it`() =
        runBlocking {
            serve(listOf(Phone(1, 10)))
            coEvery { api.switchPhone(any(), any()) } answers {
                switches += firstArg<ByteArray>() to secondArg<List<ByteArray>>()
                Answer.Retry(0)
            }
            restore.restore(entropy)
            val left = sync.pendingSwitch()!!.first
            serve(listOf(Phone(1, 10), Phone(2, 20)))
            coEvery { api.switchPhone(any(), any()) } answers {
                switches += firstArg<ByteArray>() to secondArg<List<ByteArray>>()
                Answer.Ok(Unit)
            }

            assertEquals(Answer.Ok(Unit), restore.restore(entropy))

            assertNull(sync.pendingSwitch())
            val root = Base64.getDecoder().decode(left.root)
            val taken = Card.verify(switches.last().first, root)!!
            assertEquals(3, taken.generation)
            assertTrue(taken.kem != left.kem && taken.sign != left.sign)
        }

    @Test
    fun `points recorded while a takeover is retried go up, those held before it began never do`() =
        runBlocking {
            record(day * 86_400L + 100)
            record(day * 86_400L + 200)
            serve(listOf(Phone(1, 10)))
            coEvery { api.switchPhone(any(), any()) } answers {
                switches += firstArg<ByteArray>() to secondArg<List<ByteArray>>()
                Answer.Retry(0)
            }
            restore.restore(entropy)
            record(day * 86_400L + 300)
            serve(listOf(Phone(1, 10), Phone(2, 20)))
            coEvery { api.switchPhone(any(), any()) } answers {
                switches += firstArg<ByteArray>() to secondArg<List<ByteArray>>()
                Answer.Ok(Unit)
            }

            assertEquals(Answer.Ok(Unit), restore.restore(entropy))
            sync.seal(day * 86_400L + 43_200)

            assertEquals(1, count("SELECT SUM(count) FROM colota_blocks"))
            // Upload numbers start at 1 with the first point sent, so the server doesn't learn how many came before.
            assertEquals(2, count("SELECT upload_base FROM colota_days"))
        }

    @Test
    fun `points recorded while the history is read go up after the switch`() = runBlocking {
        record(day * 86_400L + 100)
        serve(listOf(Phone(1, 10)))
        coEvery { api.allowReading(any()) } answers { record(day * 86_400L + 200); Answer.Ok(Unit) }

        assertEquals(Answer.Ok(Unit), restore.restore(entropy))
        sync.seal(day * 86_400L + 43_200)

        assertEquals(1, count("SELECT SUM(count) FROM colota_blocks"))
    }

    @Test
    fun `a backup restored during a takeover stops it, so the archive's points never reach the account`() {
        serve(listOf(Phone(1, 10)))
        coEvery { api.allowReading(any()) } answers {
            val context = ApplicationProvider.getApplicationContext<Context>()
            val archive = File(context.cacheDir, "restored.db")
            context.getDatabasePath(DatabaseHelper.DATABASE_NAME).copyTo(archive, overwrite = true)
            DatabaseHelper.replaceLiveDatabase(context, archive)
            Answer.Ok(Unit)
        }

        assertThrows(IllegalStateException::class.java) { runBlocking { restore.restore(entropy) } }
        assertEquals(emptyList<Pair<ByteArray, List<ByteArray>>>(), switches)
    }

    @Test
    fun `bulk deletes keep the points held before a takeover, since no server has them`() = runBlocking {
        val before = record(day * 86_400L + 100)
        serve(listOf(Phone(1, 10)))
        assertEquals(Answer.Ok(Unit), restore.restore(entropy))
        record(day * 86_400L + 200)
        sync.seal(day * 86_400L + 43_200)
        db.writableDatabase.execSQL("UPDATE colota_blocks SET state = 1")

        db.updateLocationNote(before, "Lunch")

        assertEquals(DatabaseHelper.NotBackedUp(points = 1, days = 1), db.countNotBackedUp(Long.MAX_VALUE))
        assertEquals(1, db.deleteOlderThan(0))
        assertEquals(before.toInt(), count("SELECT id FROM locations"))
        assertEquals(1, count("SELECT COUNT(*) FROM locations"))
    }

    @Test
    fun `an account without keys answers 404, so the screen offers to create one instead`() = runBlocking {
        coEvery { api.device() } returns Answer.Ok(DeviceInfo("device-row", "Pixel", null))

        assertEquals(Answer.Refused(404), restore.restore(entropy))
        assertEquals(emptyList<ByteArray>(), grants)
    }

    @Test
    fun `without a fresh unlock nothing is sent, since the words could not be kept to show again`() {
        keystore.unlocked = false

        assertThrows(UserNotAuthenticatedException::class.java) { runBlocking { restore.restore(entropy) } }

        coVerify(exactly = 0) { api.device() }
    }

    @Test
    fun `a phone with an account of its own can't restore over it`() {
        val own = Phone(1, 30)
        sync.start(own.card, own.bytes)

        assertThrows(IllegalStateException::class.java) { runBlocking { restore.restore(entropy) } }
        assertNull(keys.words())
    }

    /** Answers the account with [phones]' cards and these days, all on one page. */
    private fun serve(phones: List<Phone>, vararg days: StoredDay) {
        val first = days.minOfOrNull { it.day }
        val last = days.maxOfOrNull { it.day }
        val info = AccountInfo(account, phones.size, phones.map { it.bytes }, first, last)
        coEvery { api.account() } returns Answer.Ok(info)
        if (first != null && last != null) {
            coEvery { api.days(first, last, true) } returns Answer.Ok(DaysPage(days.toList(), null))
        }
    }

    private fun record(timestamp: Long): Long {
        val values = ContentValues().apply {
            put("latitude", 48.1)
            put("longitude", 11.5)
            put("timestamp", timestamp)
            put("created_at", timestamp * 1000)
        }
        return db.writableDatabase.insertOrThrow(DatabaseHelper.TABLE_LOCATIONS, null, values)
    }

    private fun count(sql: String) = db.readableDatabase.rawQuery(sql, null).use { it.moveToFirst(); it.getInt(0) }

    private fun resetSingleton() {
        DatabaseHelper::class.java.getDeclaredField("INSTANCE").apply { isAccessible = true }.set(null, null)
        ApplicationProvider.getApplicationContext<Context>().deleteDatabase(DatabaseHelper.DATABASE_NAME)
    }

    private fun base64(bytes: ByteArray) = Base64.getEncoder().encodeToString(bytes)
}
