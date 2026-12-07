package com.Colota.sync.colota

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import com.Colota.data.DatabaseHelper
import com.Colota.util.SecureStorageHelper
import io.mockk.every
import io.mockk.mockk
import kotlinx.coroutines.runBlocking
import org.json.JSONArray
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import java.net.URLDecoder
import java.security.MessageDigest
import java.time.LocalDate
import java.util.Base64
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey

/**
 * Everything the app sends Colota Server from pairing to unpairing, a takeover by a new phone included, searched for
 * the points and every secret key as bytes, hex or base64. Block headers name each block's day and its first and last second
 * on purpose, so times are not searched.
 */
@RunWith(RobolectricTestRunner::class)
class ColotaLeakTest {

    private class FakeKeystore : ColotaKeys.Keystore {
        val keys = mutableMapOf<String, SecretKey>()

        override fun key(alias: String): SecretKey? = keys[alias]

        override fun create(alias: String, needsUnlock: Boolean): SecretKey =
            KeyGenerator.getInstance("AES").apply { init(256) }.generateKey().also { keys[alias] = it }

        override fun delete(alias: String) {
            keys.remove(alias)
        }
    }

    private val context = ApplicationProvider.getApplicationContext<Context>()
    private val day = 20787
    private val note = "Gartenhaus hinter der Isarbruecke"
    private val password = "Lindwurm am Viktualienmarkt"
    private val server = WireServer()
    private lateinit var db: DatabaseHelper

    /** One phone with its own database, keys and stored token, as the app wires them. */
    private inner class Phone(prefs: String) {
        private val stored = mutableMapOf<String, String>()
        private val storage = mockk<SecureStorageHelper> {
            every { getString(any(), any()) } answers { stored[firstArg()] ?: secondArg() }
            every { commitStrings(any()) } answers { stored.putAll(firstArg()) }
            every { commitRemove(any()) } answers { stored.keys.removeAll(firstArg<Collection<String>>().toSet()) }
        }
        private val api = { url: String, token: String? -> ColotaApi(url, token) }
        val keys = ColotaKeys(context.getSharedPreferences(prefs, Context.MODE_PRIVATE), FakeKeystore())
        val sync: ColotaSync
        val pairing: ColotaPairing
        val restore: ColotaRestore
        val unpairing: ColotaUnpairing
        val browserReading: BrowserReading
        val phoneUnlock: PhoneUnlock

        init {
            if (::db.isInitialized) db.close()
            resetSingleton()
            context.deleteDatabase(DatabaseHelper.DATABASE_NAME)
            db = DatabaseHelper.getInstance(context)
            sync = ColotaSync(db, keys)
            pairing = ColotaPairing(storage, keys, sync, api)
            restore = ColotaRestore(storage, keys, sync, api) { at(86_400 + 3_600) }
            unpairing = ColotaUnpairing(storage, keys, sync, api)
            browserReading = BrowserReading(storage, keys, sync, api)
            phoneUnlock = PhoneUnlock(storage, keys, sync, api)
        }

        suspend fun record(offset: Long, note: String? = null) {
            val id = db.saveLocation(latitude = 48.1371234, longitude = 11.5754321, altitude = 517, timestamp = at(offset))
            if (note != null) db.updateLocationNote(id, note)
            send(at(offset + 1))
        }

        suspend fun send(now: Long) = assertEquals(Answer.Ok(Unit), sync.sync(storage.pairedClient(api)!!) { now })

        /** Hides the trash and deletes what is due for good, as a pass does. */
        suspend fun trash(now: Long) {
            val client = storage.pairedClient(api)!!
            val trash = (client.trash() as Answer.Ok).value
            sync.applyTrash(trash)
            assertEquals(Answer.Ok(Unit), sync.purge(client, trash) { now })
        }
    }

    @After
    fun tearDown() {
        server.close()
        db.close()
        resetSingleton()
    }

    @Test
    fun `nothing sent from pairing to unpairing carries a point or a secret key in readable form`() = runBlocking {
        val old = Phone("colota_leak_old")
        assertEquals(Answer.Ok(Unit), old.pairing.pair(server.url, "pairing-code", "Pixel"))
        assertEquals(Answer.Ok(false), old.pairing.accountHasKeys())
        val words = old.pairing.createAccount()
        // Noon UTC lies on the same date in the phone zone of any test run.
        old.record(-43_200)
        old.record(3_600, note)
        // The next day the day's points go up again as one day block under the month's key.
        old.send(at(86_400 + 3_600))
        val trashed = LocalDate.ofEpochDay(day - 1L)
        server.trash = listOf(TrashEntry(TRASH_ID, trashed, trashed, at(86_400 + 3_600), due = true))
        old.trash(at(86_400 + 3_660))
        assertEquals("The trashed date was deleted for good", emptyList<TrashEntry>(), server.trash)
        assertEquals(Answer.Ok(false), old.browserReading.stored())
        assertTrue(old.browserReading.turnOn(password) is Answer.Ok)
        server.browserKey = ColotaObjects.readerPublic(ByteArray(32) { 3 })
        val keyHash = Base64.getUrlEncoder().withoutPadding()
            .encodeToString(MessageDigest.getInstance("SHA-256").digest(server.browserKey))
        assertEquals(Answer.Ok(Unit), old.phoneUnlock.answer(UNLOCK_ID, keyHash))
        val entropy = old.keys.words()!!
        val oldKeys = old.keys.phone()!!

        val new = Phone("colota_leak_new")
        assertEquals(Answer.Ok(Unit), new.pairing.pair(server.url, "pairing-code", "Pixel"))
        assertEquals(Answer.Ok(true), new.pairing.accountHasKeys())
        assertEquals(Answer.Ok(Unit), new.restore.restore(entropy))
        assertEquals("The new phone asks for no password", Answer.Ok(true), new.browserReading.stored())
        new.record(86_400 + 7_200)
        val newKeys = new.keys.phone()!!
        assertTrue(new.unpairing.unpair())

        val requests = server.requests()
        assertEquals(
            "Every route of the flow was used, so a flow that stopped early can't pass",
            setOf(
                "POST /v1/pair", "GET /v1/account", "POST /v1/account", "POST /v1/batches", "GET /v1/device",
                "POST /v1/account/read", "GET /v1/days", "POST /v1/account/switch", "PUT /v1/account/wrapped-key",
                "DELETE /v1/device", "GET /v1/trash", "POST /v1/deletions", "DELETE /v1/trash/$TRASH_ID",
                "GET /v1/unlock-requests/$UNLOCK_ID", "POST /v1/unlock-requests/$UNLOCK_ID"
            ),
            requests.map { "${it.method} ${it.target.substringBefore('?')}" }.toSet()
        )
        val recoverySeed = RecoveryWords.recoverySeed(entropy)
        val signers = listOf(oldKeys, newKeys).map { decode(it.signPublic()) }
        val readers = mapOf("old phone" to oldKeys.kem, "recovery key" to recoverySeed, "new phone" to newKeys.kem)
        val copies = sent(requests, "keyCopies")
        val opened = copies.map { copy ->
            readers.entries.firstNotNullOfOrNull { (reader, seed) ->
                signers.firstNotNullOfOrNull { ColotaObjects.openKeyCopy(copy, it, seed) }?.let { reader to it }
            } ?: throw AssertionError("A sent key copy doesn't open")
        }
        val oldDayKey = sent(requests, "blocks")
            .map { BlockHeader.fromJson(Signed.unframe(Signed.unframe(it, 2)!![0], 3)!![0])!! }
            .first { it.day == day && it.generation == 1 }.key
        assertEquals(
            "Each reader got the old phone's day key, the new phone through its takeover",
            readers.keys, opened.filter { (_, it) -> it.first.key == oldDayKey }.map { it.first }.toSet()
        )
        val dayKeys = opened.associate { (_, it) -> it.first.key to it.second }
        val blocks = sent(requests, "blocks")
        val openedBlocks = blocks.map { block ->
            signers.firstNotNullOfOrNull { ColotaObjects.openBlock(block, it, dayKeys::get) }
                ?: throw AssertionError("A sent block doesn't open")
        }
        val plaintexts = openedBlocks.map { it.second }
        val points = openedBlocks.flatMap { (header, plaintext) ->
            val extra = if (header.kind == BlockHeader.SUMMARY) 2 else 0
            BlockPoints.decodeColumns(BlockPoints.unpack(plaintext), extra).first
        }
        assertTrue("A block holds the note", points.any { it.note == note })
        assertTrue("The new phone's point went up", points.any { it.time == 7_200 })
        // A repeated IV under one day key, or a repeated encapsulation, would let the server combine two ciphertexts.
        val nonces = (blocks + copies).map { Signed.unframe(Signed.unframe(it, 2)!![0], 3)!![1].toList() }
        assertEquals("No IV or encapsulation repeats", nonces.size, nonces.toSet().size)

        val keys = mapOf(
            "the words' entropy" to entropy,
            "the root seed" to RecoveryWords.rootSeed(entropy),
            "the recovery seed" to recoverySeed,
            "the old phone's kem seed" to oldKeys.kem,
            "the old phone's sign seed" to oldKeys.sign,
            "the new phone's kem seed" to newKeys.kem,
            "the new phone's sign seed" to newKeys.sign
        ) + dayKeys.mapKeys { "day key ${it.key}" }
        val secrets = keys.flatMap { (name, key) ->
            listOf(name to key) + (0..key.size - 8).map { "8 bytes of $name" to key.copyOfRange(it, it + 8) }
        } + listOf(
            "the recovery words" to words.joinToString(" ").toByteArray(),
            "the password" to password.toByteArray(),
            "the note" to note.toByteArray(),
            "the latitude" to "48.1371".toByteArray(),
            "the longitude" to "11.5754".toByteArray(),
            "the latitude in 1e-7 degrees" to "4813712".toByteArray(),
            "the longitude in 1e-7 degrees" to "1157543".toByteArray()
        ) + plaintexts.flatMap { listOf("a block's plaintext" to it, "a block's points" to BlockPoints.unpack(it)) }
        val found = requests.flatMap { request ->
            val text = readable(request)
            secrets.flatMap { (name, secret) ->
                forms(secret).filter { (_, form) -> text.contains(form) }
                    .map { (encoding, _) -> "$name as $encoding in ${request.method} ${request.target}" }
            }
        }.distinct()
        assertEquals(emptyList<String>(), found)
    }

    private fun sent(requests: List<LocalServer.Request>, name: String): List<ByteArray> = requests
        .filter { it.body.isNotEmpty() }
        .map { JSONObject(String(it.body)) }
        .flatMap { json ->
            when (val value = json.opt(name)) {
                is String -> listOf(decode(value))
                is JSONArray -> List(value.length()) { decode(value.getString(it)) }
                else -> emptyList()
            }
        }

    /** The request as sent and every base64 text inside it decoded, down to the fields of signed objects. */
    private fun readable(request: LocalServer.Request): String {
        val target = "${request.target} ${URLDecoder.decode(request.target, "UTF-8")}"
        val head = "${request.method} $target\n" + request.headers.entries.joinToString("\n")
        // org.json writes `/` as `\/`, which would cut a base64 text in two.
        val texts = mutableListOf(head, latin1(request.body).replace("\\/", "/"))
        var next = texts.toList()
        while (next.isNotEmpty()) {
            next = next.flatMap { text -> BASE64.findAll(text).mapNotNull { decodeAny(it.value) }.map(::latin1).toList() }
            texts += next
        }
        return texts.joinToString("\n")
    }

    private fun forms(secret: ByteArray): List<Pair<String, String>> {
        val hex = secret.joinToString("") { "%02x".format(it) }
        return listOf(
            "bytes" to latin1(secret),
            "hex" to hex,
            "HEX" to hex.uppercase(),
            "base64" to Base64.getEncoder().withoutPadding().encodeToString(secret),
            "base64url" to Base64.getUrlEncoder().withoutPadding().encodeToString(secret)
        )
    }

    private fun decodeAny(text: String): ByteArray? = runCatching {
        if (text.any { it == '-' || it == '_' }) Base64.getUrlDecoder().decode(text) else decode(text)
    }.getOrNull()

    private fun at(offset: Long) = day * 86_400L + offset

    private fun latin1(bytes: ByteArray) = String(bytes, Charsets.ISO_8859_1)

    private fun decode(text: String) = Base64.getDecoder().decode(text)

    private fun resetSingleton() =
        DatabaseHelper::class.java.getDeclaredField("INSTANCE").apply { isAccessible = true }.set(null, null)

    private companion object {
        val BASE64 = Regex("[A-Za-z0-9+/_-]{8,}={0,2}")
        const val TRASH_ID = "6f1c2b8e-0d4a-4c43-9a51-2f7e8d3b1a90"
        const val UNLOCK_ID = "3b9f6c1e-7a24-4d58-9c0b-5e1f2a6d8c47"
    }
}
