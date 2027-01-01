package com.Colota.colotaserver

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import com.Colota.colotaserver.blocks.PointRows
import com.Colota.colotaserver.browser.BrowserReading
import com.Colota.colotaserver.browser.PhoneUnlock
import com.Colota.colotaserver.format.BlockHeader
import com.Colota.colotaserver.format.BlockPoints
import com.Colota.colotaserver.format.ColotaObjects
import com.Colota.colotaserver.format.Signed
import com.Colota.colotaserver.format.TripEditList
import com.Colota.colotaserver.keys.ColotaKeys
import com.Colota.colotaserver.keys.SeedKeys
import com.Colota.colotaserver.live.LiveLinks
import com.Colota.colotaserver.live.LiveSharing
import com.Colota.colotaserver.maplayers.MapLayers
import com.Colota.colotaserver.places.AccountPlaces
import com.Colota.colotaserver.pairing.ColotaPairing
import com.Colota.colotaserver.pairing.ColotaUnpairing
import com.Colota.colotaserver.status.StatusSender
import com.Colota.colotaserver.sync.ColotaSync
import com.Colota.colotaserver.takeover.ColotaRestore
import com.Colota.colotaserver.tripedits.AccountTripEdits
import com.Colota.data.DatabaseHelper
import com.Colota.data.replacePlaces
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
import java.time.LocalDate
import java.util.Base64
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey

/**
 * Everything the app sends Colota Server from pairing to unpairing, a live link, a named place and a takeover by a new
 * phone included, searched for the points and every secret key as bytes, hex or base64. Block headers name each
 * block's day and its first and last second on purpose, so times are not searched.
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
    private val placeName = "Laube am Nordbad"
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
        val live: LiveSharing
        val status: StatusSender
        val places: AccountPlaces
        val tripEdits: AccountTripEdits
        val mapLayers = MapLayers(storage, api)
        var nowMs = 0L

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
            live = LiveSharing(LiveLinks(storage), db, storage, api) { nowMs }
            status = StatusSender(db, keys, { StatusSender.PhoneFacts("Pixel 7", "16", "1.23.0", true, true, true, false) })
            places = AccountPlaces(db, keys)
            tripEdits = AccountTripEdits(db, keys)
        }

        /** Names a place where the points are and sends it, as a pass does, then reads it back as JS would. */
        suspend fun namePlace(name: String) {
            val list = JSONObject().put(
                "places",
                JSONArray().put(
                    JSONObject().put("id", "gRk0pXmpKidRqRNGR-MHdw").put("name", name).put("lat", 481371234)
                        .put("lon", 115754321).put("radius", 50).put("added", at(0))
                )
            ).toString()
            assertTrue(db.replacePlaces(null, list))
            val client = storage.pairedClient(api)!!
            places.push(client)
            assertEquals(list, (places.pull(client) as Answer.Ok).value.list)
        }

        /** Splits the day's trip where the browser merged it before, so the pass writes the split into the list. */
        suspend fun splitOverBrowser() {
            val blockKey = SeedKeys.block(keys.seed()!!)
            val merged = """{"edits":[{"before":${at(-43_200)},"after":${at(3_600)},"action":0,"at":1700000000}]}"""
            server.tripEdits = Base64.getEncoder().encodeToString(ColotaObjects.sealTripEdits(merged, blockKey))
            db.addBoundaryOverrides(listOf(Triple(at(-43_200), at(3_600), DatabaseHelper.BOUNDARY_ACTION_SPLIT)))
            tripEdits.sync(storage.pairedClient(api)!!)
            val stored = ColotaObjects.openTripEdits(Base64.getDecoder().decode(server.tripEdits), blockKey)
            assertEquals(DatabaseHelper.BOUNDARY_ACTION_SPLIT, TripEditList.of(stored)!!.edits.single().action)
        }

        suspend fun sendStatus() {
            val upTo = PointRows.newestId(db.readableDatabase)
            assertEquals(Answer.Ok(Unit), status.send(storage.pairedClient(api)!!, upTo))
        }

        suspend fun record(offset: Long, note: String? = null) {
            val id = db.saveLocation(latitude = 48.1371234, longitude = 11.5754321, altitude = 517, timestamp = at(offset))
            if (note != null) db.updateLocationNote(id, note)
            send(at(offset + 1))
        }

        suspend fun send(now: Long) = assertEquals(Answer.Ok(Unit), sync.sync(storage.pairedClient(api)!!) { now })

        /** Hides the trash, sends what was deleted here and deletes what is due for good, as a pass does. */
        suspend fun trash(now: Long) {
            assertEquals(Answer.Ok(Unit), sync.syncTrash(storage.pairedClient(api)!!) { now })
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
        assertEquals(Answer.Ok(null), old.pairing.accountKeys())
        val words = old.pairing.createAccount()
        // Noon UTC lies on the same date in the phone zone of any test run.
        old.record(-43_200)
        old.record(3_600, note)
        old.sendStatus()
        old.namePlace(placeName)
        old.splitOverBrowser()
        old.mapLayers.refresh()
        // The next day the day's points go up again as one day block.
        old.send(at(86_400 + 3_600))
        val trashed = LocalDate.ofEpochDay(day - 1L)
        val oldKey = SeedKeys.block(old.keys.seed()!!)
        server.trash = listOf(
            storedTrash(oldKey, TRASH_ID, trashedDays(trashed), trashedAt = at(86_400 + 3_600), due = true)
        )
        old.trash(at(86_400 + 3_660))
        assertEquals("The trashed date was deleted for good", emptyList<StoredTrash>(), server.trash)
        assertEquals(1, old.sync.moveToTrash("point", listOf(at(3_600)..at(3_600))))
        old.trash(at(86_400 + 3_670))
        assertEquals("The point deleted on the phone went to the trash", 1, server.trash.size)
        assertEquals(Answer.Ok(false), old.pairing.accountKeys())
        assertEquals(Answer.Ok(Unit), old.browserReading.turnOn(password))
        assertEquals(Answer.Ok("Firefox on Linux"), old.phoneUnlock.browser(UNLOCK_ID))
        val browserKey = ByteArray(32) { 3 }
        val code = Base64.getUrlEncoder().withoutPadding().encodeToString(browserKey)
        assertEquals(Answer.Ok(Unit), old.phoneUnlock.answer(UNLOCK_ID, code))
        old.nowMs = at(86_400 + 3_700) * 1000
        val link = (old.live.create(1) as Answer.Ok).value
        val liveKey = Base64.getUrlDecoder().decode(link.url.substringAfterLast('.'))
        old.record(86_400 + 3_800)
        old.live.run(online = true)
        old.live.end(link.id)
        assertTrue(old.live.finishEnding())
        val seed = old.keys.seed()!!
        val oldPhone = old.sync.account()!!.device

        val new = Phone("colota_leak_new")
        assertEquals(Answer.Ok(Unit), new.pairing.pair(server.url, "pairing-code", "Pixel"))
        assertEquals(Answer.Ok(true), new.pairing.accountKeys())
        assertEquals("The password alone takes over", Answer.Ok(Unit), new.restore.restore(null, password))
        assertEquals("The new phone asks for no password", Answer.Ok(true), new.pairing.accountKeys())
        new.record(86_400 + 7_200)
        val newPhone = new.sync.account()!!.device
        assertTrue(new.unpairing.unpair())

        val requests = server.requests()
        assertEquals(
            "Every route of the flow was used, so a flow that stopped early can't pass",
            setOf(
                "POST /v1/pair", "GET /v1/account", "POST /v1/account", "POST /v1/batches", "GET /v1/device",
                "GET /v1/days", "POST /v1/account/switch", "PUT /v1/account/wrapped-key",
                "POST /v1/account/wrapped-key", "DELETE /v1/device", "GET /v1/trash", "POST /v1/trash",
                "POST /v1/deletions",
                "DELETE /v1/trash/$TRASH_ID", "GET /v1/unlock-requests/$UNLOCK_ID",
                "POST /v1/unlock-requests/$UNLOCK_ID", "POST /v1/live-links",
                "POST /v1/live-links/${WireServer.LINK}/blocks", "DELETE /v1/live-links/${WireServer.LINK}",
                "PUT /v1/device/status", "GET /v1/places", "PUT /v1/places", "GET /v1/trip-edits",
                "PUT /v1/trip-edits", "GET /v1/map/layers"
            ),
            requests.map { "${it.method} ${it.target.substringBefore('?')}" }.toSet()
        )
        val blockKey = SeedKeys.block(seed)
        val (liveRequests, otherRequests) = requests.partition { it.target.startsWith("/v1/live-links/") }
        val blocks = sent(otherRequests, "blocks")
        val livePlaintexts = sent(liveRequests, "blocks").map { openLive(it, liveKey).second }
        assertEquals("The point after the link went out live", 1, livePlaintexts.size)
        val openedBlocks = blocks.map {
            ColotaObjects.openBlock(it, blockKey) ?: throw AssertionError("A sent block doesn't open")
        }
        assertEquals(
            "Each phone's blocks carry its own phone ID",
            setOf(oldPhone, newPhone), openedBlocks.map { it.first.device }.toSet()
        )
        val plaintexts = openedBlocks.map { it.second }
        val points = openedBlocks.flatMap { (header, plaintext) ->
            val extra = if (header.kind == BlockHeader.SUMMARY) 2 else 0
            BlockPoints.decodeColumns(BlockPoints.unpack(plaintext), extra).first
        }
        assertTrue("A block holds the note", points.any { it.note == note })
        assertTrue("The new phone's point went up", points.any { it.time == 7_200 })
        // One block key seals every block, so a repeated IV would let the server combine two ciphertexts.
        val ivs = blocks.map { Signed.unframe(it, 3)!![1].toList() }
        assertEquals("No IV repeats", ivs.size, ivs.toSet().size)

        val keys = mapOf(
            "the seed" to seed, "the block key" to blockKey, "the browser's one-time key" to browserKey,
            "the live link's key" to liveKey
        )
        val secrets = keys.flatMap { (name, key) ->
            listOf(name to key) + (0..key.size - 8).map { "8 bytes of $name" to key.copyOfRange(it, it + 8) }
        } + listOf(
            "the recovery words" to words.joinToString(" ").toByteArray(),
            "the password" to password.toByteArray(),
            "the note" to note.toByteArray(),
            "the place's name" to placeName.toByteArray(),
            "the latitude" to "48.1371".toByteArray(),
            "the longitude" to "11.5754".toByteArray(),
            "the latitude in 1e-7 degrees" to "4813712".toByteArray(),
            "the longitude in 1e-7 degrees" to "1157543".toByteArray()
        ) + sent(otherRequests, "status").map {
            "the status's plaintext" to openStatus(it, "device-1", blockKey)
        } + sent(otherRequests, "places").map {
            "the places list" to ColotaObjects.openPlaces(it, blockKey)!!.toByteArray()
        } + sent(otherRequests, "edits").map {
            "the trip edits" to ColotaObjects.openTripEdits(it, blockKey)!!.toByteArray()
        } + server.trash.map {
            "the trash entry" to ColotaObjects.openTrash(it.id, it.sealed, blockKey)!!.toByteArray()
        } + (plaintexts + livePlaintexts).flatMap {
            listOf("a block's plaintext" to it, "a block's points" to BlockPoints.unpack(it))
        }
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

    /** The request as sent and every base64 text inside it decoded, down to the fields of framed objects. */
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
