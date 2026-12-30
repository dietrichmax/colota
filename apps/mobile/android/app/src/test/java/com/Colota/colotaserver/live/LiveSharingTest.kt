package com.Colota.colotaserver.live

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import com.Colota.colotaserver.Answer
import com.Colota.colotaserver.ColotaApi
import com.Colota.colotaserver.LocalServer
import com.Colota.colotaserver.WireServer.Companion.LINK
import com.Colota.colotaserver.format.BlockPoint
import com.Colota.colotaserver.format.BlockPoints
import com.Colota.colotaserver.openLive
import com.Colota.data.DatabaseHelper
import com.Colota.util.SecureStorageHelper
import com.Colota.util.SecureStorageHelper.Companion.KEY_COLOTA_DEVICE_TOKEN
import com.Colota.util.SecureStorageHelper.Companion.KEY_COLOTA_SERVER_URL
import io.mockk.every
import io.mockk.mockk
import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import java.security.MessageDigest
import java.util.Base64
import java.util.Collections

/** A phone shares its live location with a stand-in server, which sees the blocks but never the link's key. */
@RunWith(RobolectricTestRunner::class)
class LiveSharingTest {

    private val stored = mutableMapOf<String, String>()
    private val storage = mockk<SecureStorageHelper> {
        every { getString(any(), any()) } answers { stored[firstArg()] ?: secondArg() }
        every { commitStrings(any()) } answers { stored.putAll(firstArg()) }
        every { commitRemove(any()) } answers { firstArg<Collection<String>>().forEach { stored.remove(it) } }
    }

    private val requests: MutableList<LocalServer.Request> = Collections.synchronizedList(mutableListOf())
    /** The live links the server runs; a link ended or never created answers 404. */
    private val serverLinks = Collections.synchronizedSet(mutableSetOf<String>())
    @Volatile private var down = false
    @Volatile private var ends = "2026-12-11T11:00:00Z"
    /** Answers block uploads in place of the usual results, as a refusal would. */
    @Volatile private var blocksReply: String? = null
    private val server = LocalServer(::answer)

    private var now = START * 1000
    private var changes = 0
    /** The links marked as ending whenever an end was queued. */
    private val queued = mutableListOf<List<String>>()
    private lateinit var db: DatabaseHelper
    private lateinit var sharing: LiveSharing

    @Before
    fun setUp() {
        DatabaseHelper::class.java.getDeclaredField("INSTANCE").apply { isAccessible = true }.set(null, null)
        ApplicationProvider.getApplicationContext<Context>().deleteDatabase(DatabaseHelper.DATABASE_NAME)
        db = DatabaseHelper.getInstance(ApplicationProvider.getApplicationContext())
        stored[KEY_COLOTA_SERVER_URL] = server.url + "/"
        stored[KEY_COLOTA_DEVICE_TOKEN] = "token"
        sharing = LiveSharing(LiveLinks(storage), db, storage, { url, token -> ColotaApi(url, token) }, { changes++ }, {
            queued += LiveLinks(storage).all().filter { it.ending }.map { it.id }
        }) { now }
    }

    @After
    fun tearDown() = server.close()

    private fun answer(request: LocalServer.Request): String {
        requests += request
        if (down) return LocalServer.reply(503)
        val path = request.target
        return when {
            request.method == "POST" && path == "/v1/live-links" -> {
                serverLinks += LINK
                LocalServer.reply(201, """{"id":"$LINK","endsAt":"$ends"}""")
            }
            LINK !in serverLinks -> LocalServer.reply(404, """{"status":404}""", LocalServer.PROBLEM)
            request.method == "POST" && blocksReply != null -> blocksReply!!
            request.method == "POST" -> {
                val blocks = JSONObject(String(request.body)).getJSONArray("blocks")
                val results = List(blocks.length()) {
                    val hash = MessageDigest.getInstance("SHA-256").digest(Base64.getDecoder().decode(blocks.getString(it)))
                    """{"hash":"${Base64.getEncoder().encodeToString(hash)}","result":"stored"}"""
                }
                LocalServer.reply(200, """{"blocks":[${results.joinToString(",")}]}""")
            }
            request.method == "DELETE" -> {
                serverLinks -= LINK
                LocalServer.reply(204)
            }
            else -> LocalServer.reply(400)
        }
    }

    private fun save(at: Long) = db.saveLocation(
        latitude = 48.1, longitude = 11.5, accuracy = 5.0, altitude = 520, speed = 1.0, bearing = 90.0,
        battery = 50, battery_status = 1, timestamp = at
    )

    private fun blocksSent() = requests.filter { it.method == "POST" && it.target.endsWith("/blocks") }
        .map { request ->
            val list = JSONObject(String(request.body)).getJSONArray("blocks")
            List(list.length()) { Base64.getDecoder().decode(list.getString(it)) }
        }

    private fun open(block: ByteArray, key: ByteArray): Pair<JSONObject, List<BlockPoint>> {
        val (json, plaintext) = openLive(block, key)
        return JSONObject(String(json)) to BlockPoints.decode(BlockPoints.unpack(plaintext))
    }

    private fun create(hours: Int = 1): ByteArray {
        val link = (runBlocking { sharing.create(hours) } as Answer.Ok).value
        // The viewer's page takes exactly 43 characters of base64url after the ID.
        assertTrue(link.url, Regex("""\Q${server.url}\E/#live=$LINK\.[A-Za-z0-9_-]{43}""").matches(link.url))
        return Base64.getUrlDecoder().decode(link.url.substringAfterLast('.'))
    }

    @Test
    fun `a link shares only the time and position of what is recorded after it was made`() = runBlocking {
        save(START - 60)
        val key = create()
        assertEquals(1, changes)
        assertEquals(listOf(LINK), sharing.running().map { it.id })

        val after = save(START + 30)
        db.updateLocationNote(after, "Dentist")
        // An import adds rows above the link's cursor whose time lies before it.
        save(START - 3600)
        sharing.run(online = true)

        val (header, points) = open(blocksSent().single().single(), key)
        assertEquals(Base64.getEncoder().encodeToString(Base64.getUrlDecoder().decode(LINK)), header.getString("link"))
        assertEquals((START / 86_400).toInt(), header.getInt("day"))
        assertEquals(START, header.getLong("sealed"))
        val none = BlockPoint.UNKNOWN
        assertEquals(
            "The viewer's page shows nothing else, so no note, battery, speed, height, accuracy or time zone goes out",
            BlockPoint(
                ((START + 30) % 86_400).toInt(), 481_000_000, 115_000_000,
                none, none, none, none, none, none, "UTC", null, none
            ),
            points.single()
        )

        sharing.run(online = true)
        assertEquals("Points already sent go out once", 1, blocksSent().size)
    }

    @Test
    fun `points on both sides of UTC midnight go out as one block per day`() = runBlocking {
        val key = create()
        val nextDay = (START / 86_400 + 1) * 86_400
        save(START + 30)
        save(nextDay + 10)
        sharing.run(online = true)

        val days = blocksSent().single().map { open(it, key).first.getInt("day") }
        assertEquals(listOf((START / 86_400).toInt(), (nextDay / 86_400).toInt()), days)
    }

    @Test
    fun `a batch whose answer was lost goes out again byte for byte, so no point is stored twice`() = runBlocking {
        create()
        save(START + 30)
        down = true
        sharing.run(online = true)
        down = false
        save(START + 40)
        sharing.run(online = true)

        val (lost, again) = blocksSent()
        assertEquals(lost.size, again.size)
        lost.zip(again).forEach { (a, b) -> assertArrayEquals(a, b) }
        sharing.run(online = true)
        assertEquals("The point recorded meanwhile goes out next", 3, blocksSent().size)
    }

    @Test
    fun `a refused batch is not sent again, so one bad block can't stop the link`() = runBlocking {
        create()
        save(START + 30)
        blocksReply = LocalServer.reply(413, """{"status":413}""", LocalServer.PROBLEM)
        sharing.run(online = true)
        blocksReply = null
        sharing.run(online = true)

        assertEquals(1, blocksSent().size)
        assertEquals(LINK, sharing.running().single().id)
    }

    @Test
    fun `a link the server ended or whose time is up stops sending and leaves the notification`() = runBlocking {
        create()
        assertEquals(END, sharing.runningUntil())
        serverLinks.clear()
        save(START + 30)
        sharing.run(online = true)
        assertTrue(sharing.running().isEmpty())
        assertEquals(2, changes)

        create()
        now = END * 1000
        sharing.run(online = false)
        assertNull(sharing.runningUntil())
        assertEquals(4, changes)
    }

    @Test
    fun `a link ends after the hours the user chose by the phone's clock, so the server can't keep it sharing longer`() {
        ends = "2026-12-12T10:00:00Z"
        create(8)
        assertEquals(START + 8 * 3600, sharing.runningUntil())
        assertEquals(listOf(START + 8 * 3600), sharing.running().map { it.endsAt })
    }

    @Test
    fun `a phone removed in the browser stops sharing, since the server ended its links`() = runBlocking {
        create()
        save(START + 30)
        blocksReply = LocalServer.reply(401, """{"status":401}""", LocalServer.PROBLEM)
        sharing.run(online = true)

        assertTrue(LiveLinks(storage).all().isEmpty())
        assertNull(sharing.runningUntil())
        assertEquals(2, changes)
    }

    @Test
    fun `an end stops sending at once and reaches the server once it answers`() = runBlocking {
        create()
        sharing.end(LINK)
        assertTrue(sharing.running().isEmpty())
        assertEquals("The queued end finds the link marked", listOf(listOf(LINK)), queued)

        save(START + 30)
        sharing.run(online = true)
        assertTrue("Nothing goes out for an ending link", blocksSent().isEmpty())

        down = true
        assertFalse("The link still runs on the server", sharing.finishEnding())
        down = false
        assertTrue(sharing.finishEnding())
        assertTrue(LiveLinks(storage).all().isEmpty())
        assertTrue(LINK !in serverLinks)
    }

    @Test
    fun `ending all stops every link and queues their end`() {
        create()
        LiveLinks(storage).add(LiveLink("other", ByteArray(32), START, END, after = 0))
        sharing.endAll()
        assertTrue(sharing.running().isEmpty())
        assertEquals(listOf(listOf(LINK, "other")), queued)
    }

    @Test
    fun `an end is given up once the link's time is up, since the server deletes it itself`() = runBlocking {
        create()
        sharing.end(LINK)
        down = true
        now = END * 1000
        assertTrue(sharing.finishEnding())
        assertTrue(LiveLinks(storage).all().isEmpty())
    }

    @Test
    fun `an unpaired phone has no link left to end`() = runBlocking {
        create()
        sharing.end(LINK)
        stored.remove(KEY_COLOTA_DEVICE_TOKEN)
        assertTrue(sharing.finishEnding())
        assertTrue(requests.none { it.method == "DELETE" })
    }

    @Test
    fun `without a network nothing goes out and the link keeps running`() = runBlocking {
        create()
        save(START + 30)
        sharing.run(online = false)
        assertTrue(requests.none { it.target.startsWith("/v1/live-links/") })
        assertEquals(END, sharing.runningUntil())
    }

    private companion object {
        // 2026-12-11T10:00:00Z, the phone's clock when the link is made.
        const val START = 1796983200L
        const val END = START + 3600
    }
}
