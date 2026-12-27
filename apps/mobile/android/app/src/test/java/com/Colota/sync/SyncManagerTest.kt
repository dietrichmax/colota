package com.Colota.sync

import com.Colota.colotaserver.sync.ColotaUploads
import com.Colota.colotaserver.live.LiveSharing
import com.Colota.bridge.LocationServiceModule
import com.Colota.data.DatabaseHelper
import com.Colota.data.QueuedLocation
import com.Colota.data.QueuedTransition
import com.Colota.sync.ApiFormat
import com.Colota.util.AppLogger
import android.net.NetworkCapabilities.TRANSPORT_CELLULAR as CELLULAR
import android.net.NetworkCapabilities.TRANSPORT_VPN as VPN
import io.mockk.*
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.test.*
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.*
import org.junit.Before
import org.junit.Test
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.concurrent.thread
import com.Colota.sync.http.NetworkManager
import com.Colota.sync.http.BatchResult
import com.Colota.network.NetworkMonitor

@OptIn(ExperimentalCoroutinesApi::class)
class SyncManagerTest {

    private lateinit var dbHelper: DatabaseHelper
    private lateinit var networkManager: NetworkManager
    private lateinit var networkMonitor: NetworkMonitor
    private val connection = MutableStateFlow<NetworkMonitor.Connection?>(null)
    private lateinit var scope: TestScope
    private lateinit var syncManager: SyncManager

    @Before
    fun setUp() {
        dbHelper = mockk(relaxed = true)
        networkManager = mockk(relaxed = true)
        networkMonitor = mockk(relaxed = true)
        every { networkMonitor.connection } returns connection
        scope = TestScope(UnconfinedTestDispatcher())
        SyncState.reset()
        syncManager = SyncManager(dbHelper, networkManager, networkMonitor, scope)
        coEvery { networkManager.sendToEndpoint(any(), any(), any(), any(), any()) } returns BatchResult.NetworkError

        mockkObject(AppLogger)
        every { AppLogger.d(any(), any()) } just Runs
        every { AppLogger.i(any(), any()) } just Runs
        every { AppLogger.w(any(), any()) } just Runs
        every { AppLogger.e(any(), any(), any()) } just Runs
    }

    @After
    fun tearDown() {
        unmockkObject(AppLogger)
        SyncState.reset()
        scope.cancel()
    }

    // --- queueAndSend: offline / no endpoint ---

    @Test
    fun `queueAndSend skips queue and send in offline mode`() = scope.runTest {
        syncManager.updateConfig(
            endpoint = "https://example.com",
            syncIntervalSeconds = 0,
            retryIntervalSeconds = 30,
            isOfflineMode = true,
            syncCondition = "any",
            syncSsid = "",
            authHeaders = emptyMap()
        )

        val payload = JSONObject().put("lat", 52.0)
        syncManager.queueAndSend(1L, payload)

        verify(exactly = 0) { dbHelper.addToQueue(any(), any()) }
        coVerify(exactly = 0) { networkManager.sendToEndpoint(any(), any(), any(), any()) }
    }

    @Test
    fun `queueAndSend adds to queue when endpoint is blank`() = scope.runTest {
        syncManager.updateConfig(
            endpoint = "",
            syncIntervalSeconds = 0,
            retryIntervalSeconds = 30,
            isOfflineMode = false,
            syncCondition = "any",
            syncSsid = "",
            authHeaders = emptyMap()
        )

        val payload = JSONObject().put("lat", 52.0)
        syncManager.queueAndSend(1L, payload)

        verify { dbHelper.addToQueue(1L, any()) }
        coVerify(exactly = 0) { networkManager.sendToEndpoint(any(), any(), any(), any()) }
    }

    // --- queueAndSend: instant mode ---

    @Test
    fun `queueAndSend instant mode sends immediately when network available`() = scope.runTest {
        syncManager.updateConfig(
            endpoint = "https://example.com",
            syncIntervalSeconds = 0,
            retryIntervalSeconds = 30,
            isOfflineMode = false,
            syncCondition = "any",
            syncSsid = "",
            authHeaders = emptyMap()
        )

        coEvery { networkMonitor.isNetworkAvailable() } returns true
        coEvery { networkManager.sendToEndpoint(any(), any(), any(), any()) } returns BatchResult.Success

        val payload = JSONObject().put("lat", 52.0)
        syncManager.queueAndSend(1L, payload)

        coVerify { networkManager.sendToEndpoint(any(), "https://example.com", emptyMap(), "POST") }
        verify { dbHelper.removeFromQueueByLocationId(1L) }
    }

    @Test
    fun `queueAndSend instant mode increments retry on failure`() = scope.runTest {
        every { dbHelper.addToQueue(any(), any()) } returns 42L

        syncManager.updateConfig(
            endpoint = "https://example.com",
            syncIntervalSeconds = 0,
            retryIntervalSeconds = 30,
            isOfflineMode = false,
            syncCondition = "any",
            syncSsid = "",
            authHeaders = emptyMap()
        )

        coEvery { networkMonitor.isNetworkAvailable() } returns true
        coEvery { networkManager.sendToEndpoint(any(), any(), any(), any()) } returns BatchResult.ServerError(500)

        val payload = JSONObject().put("lat", 52.0)
        syncManager.queueAndSend(1L, payload)

        verify { dbHelper.incrementRetryCount(42L, "5xx: 500") }
        verify(exactly = 0) { dbHelper.removeFromQueueByLocationId(any()) }
    }

    @Test
    fun `queueAndSend instant mode skips send when no network`() = scope.runTest {
        syncManager.updateConfig(
            endpoint = "https://example.com",
            syncIntervalSeconds = 0,
            retryIntervalSeconds = 30,
            isOfflineMode = false,
            syncCondition = "any",
            syncSsid = "",
            authHeaders = emptyMap()
        )

        coEvery { networkMonitor.isNetworkAvailable() } returns false

        val payload = JSONObject().put("lat", 52.0)
        syncManager.queueAndSend(1L, payload)

        verify { dbHelper.addToQueue(1L, any()) }
        coVerify(exactly = 0) { networkManager.sendToEndpoint(any(), any(), any(), any()) }
    }

    // --- queueAndSend: Wi-Fi only ---

    @Test
    fun `queueAndSend skips send when wifi only and on metered`() = scope.runTest {
        syncManager.updateConfig(
            endpoint = "https://example.com",
            syncIntervalSeconds = 0,
            retryIntervalSeconds = 30,
            isOfflineMode = false,
            syncCondition = "wifi_any",
            syncSsid = "",
            authHeaders = emptyMap()
        )

        coEvery { networkMonitor.isNetworkAvailable() } returns true
        every { networkMonitor.isUnmeteredConnection() } returns false

        val payload = JSONObject().put("lat", 52.0)
        syncManager.queueAndSend(1L, payload)

        coVerify(exactly = 0) { networkManager.sendToEndpoint(any(), any(), any(), any()) }
    }

    @Test
    fun `queueAndSend sends when wifi only and on unmetered`() = scope.runTest {
        syncManager.updateConfig(
            endpoint = "https://example.com",
            syncIntervalSeconds = 0,
            retryIntervalSeconds = 30,
            isOfflineMode = false,
            syncCondition = "wifi_any",
            syncSsid = "",
            authHeaders = emptyMap()
        )

        coEvery { networkMonitor.isNetworkAvailable() } returns true
        every { networkMonitor.isUnmeteredConnection() } returns true
        coEvery { networkManager.sendToEndpoint(any(), any(), any(), any()) } returns BatchResult.Success

        val payload = JSONObject().put("lat", 52.0)
        syncManager.queueAndSend(1L, payload)

        coVerify { networkManager.sendToEndpoint(any(), "https://example.com", any(), any()) }
    }

    // --- queueAndSend: Wi-Fi SSID ---

    @Test
    fun `queueAndSend skips send when wifi_ssid and wrong SSID`() = scope.runTest {
        syncManager.updateConfig(
            endpoint = "https://example.com",
            syncIntervalSeconds = 0,
            retryIntervalSeconds = 30,
            isOfflineMode = false,
            syncCondition = "wifi_ssid",
            syncSsid = "HomeNetwork",
            authHeaders = emptyMap()
        )

        coEvery { networkMonitor.isNetworkAvailable() } returns true
        every { networkMonitor.isConnectedToSsid("HomeNetwork") } returns false

        val payload = JSONObject().put("lat", 52.0)
        syncManager.queueAndSend(1L, payload)

        coVerify(exactly = 0) { networkManager.sendToEndpoint(any(), any(), any(), any()) }
    }

    @Test
    fun `queueAndSend sends when wifi_ssid and matching SSID`() = scope.runTest {
        syncManager.updateConfig(
            endpoint = "https://example.com",
            syncIntervalSeconds = 0,
            retryIntervalSeconds = 30,
            isOfflineMode = false,
            syncCondition = "wifi_ssid",
            syncSsid = "HomeNetwork",
            authHeaders = emptyMap()
        )

        coEvery { networkMonitor.isNetworkAvailable() } returns true
        every { networkMonitor.isConnectedToSsid("HomeNetwork") } returns true
        coEvery { networkManager.sendToEndpoint(any(), any(), any(), any()) } returns BatchResult.Success

        val payload = JSONObject().put("lat", 52.0)
        syncManager.queueAndSend(1L, payload)

        coVerify { networkManager.sendToEndpoint(any(), "https://example.com", any(), any()) }
    }

    // --- queueAndSend: VPN ---

    @Test
    fun `queueAndSend skips send when vpn condition and no VPN`() = scope.runTest {
        syncManager.updateConfig(
            endpoint = "https://example.com",
            syncIntervalSeconds = 0,
            retryIntervalSeconds = 30,
            isOfflineMode = false,
            syncCondition = "vpn",
            syncSsid = "",
            authHeaders = emptyMap()
        )

        coEvery { networkMonitor.isNetworkAvailable() } returns true
        every { networkMonitor.isVpnConnected() } returns false

        val payload = JSONObject().put("lat", 52.0)
        syncManager.queueAndSend(1L, payload)

        coVerify(exactly = 0) { networkManager.sendToEndpoint(any(), any(), any(), any()) }
    }

    @Test
    fun `queueAndSend sends when vpn condition and VPN connected`() = scope.runTest {
        syncManager.updateConfig(
            endpoint = "https://example.com",
            syncIntervalSeconds = 0,
            retryIntervalSeconds = 30,
            isOfflineMode = false,
            syncCondition = "vpn",
            syncSsid = "",
            authHeaders = emptyMap()
        )

        coEvery { networkMonitor.isNetworkAvailable() } returns true
        every { networkMonitor.isVpnConnected() } returns true
        coEvery { networkManager.sendToEndpoint(any(), any(), any(), any()) } returns BatchResult.Success

        val payload = JSONObject().put("lat", 52.0)
        syncManager.queueAndSend(1L, payload)

        coVerify { networkManager.sendToEndpoint(any(), "https://example.com", any(), any()) }
    }

    // --- queueAndSend: periodic mode ---

    @Test
    fun `queueAndSend periodic mode queues without immediate send`() = scope.runTest {
        syncManager.updateConfig(
            endpoint = "https://example.com",
            syncIntervalSeconds = 300,
            retryIntervalSeconds = 30,
            isOfflineMode = false,
            syncCondition = "any",
            syncSsid = "",
            authHeaders = emptyMap()
        )

        coEvery { networkMonitor.isNetworkAvailable() } returns true

        val payload = JSONObject().put("lat", 52.0)
        syncManager.queueAndSend(1L, payload)

        verify { dbHelper.addToQueue(1L, any()) }
        coVerify(exactly = 0) { networkManager.sendToEndpoint(any(), any(), any(), any()) }
    }

    // --- queueAndSend: bypassInterval ---

    @Test
    fun `queueAndSend bypassInterval sends despite a periodic interval`() = scope.runTest {
        syncManager.updateConfig(
            endpoint = "https://example.com",
            syncIntervalSeconds = 900,
            retryIntervalSeconds = 30,
            isOfflineMode = false,
            syncCondition = "any",
            syncSsid = "",
            authHeaders = emptyMap()
        )

        coEvery { networkMonitor.isNetworkAvailable() } returns true
        coEvery { networkManager.sendToEndpoint(any(), any(), any(), any()) } returns BatchResult.Success

        val payload = JSONObject().put("lat", 52.0)
        syncManager.queueAndSend(1L, payload, bypassInterval = true)

        coVerify { networkManager.sendToEndpoint(any(), "https://example.com", emptyMap(), "POST") }
        verify { dbHelper.removeFromQueueByLocationId(1L) }
    }

    @Test
    fun `queueAndSend bypassInterval still honours the sync condition`() = scope.runTest {
        // bypassInterval covers the interval only, never the network the user chose
        syncManager.updateConfig(
            endpoint = "https://example.com",
            syncIntervalSeconds = 900,
            retryIntervalSeconds = 30,
            isOfflineMode = false,
            syncCondition = "wifi_ssid",
            syncSsid = "HomeNetwork",
            authHeaders = emptyMap()
        )

        coEvery { networkMonitor.isNetworkAvailable() } returns true
        every { networkMonitor.isConnectedToSsid("HomeNetwork") } returns false

        val payload = JSONObject().put("lat", 52.0)
        syncManager.queueAndSend(1L, payload, bypassInterval = true)

        coVerify(exactly = 0) { networkManager.sendToEndpoint(any(), any(), any(), any()) }
        verify { dbHelper.addToQueue(1L, any()) }
    }

    @Test
    fun `queueAndSend bypassInterval leaves a failed send in the queue`() = scope.runTest {
        every { dbHelper.addToQueue(any(), any()) } returns 42L
        syncManager.updateConfig(
            endpoint = "https://example.com",
            syncIntervalSeconds = 900,
            retryIntervalSeconds = 30,
            isOfflineMode = false,
            syncCondition = "any",
            syncSsid = "",
            authHeaders = emptyMap()
        )

        coEvery { networkMonitor.isNetworkAvailable() } returns true
        coEvery { networkManager.sendToEndpoint(any(), any(), any(), any()) } returns BatchResult.ClientError(400)

        val payload = JSONObject().put("lat", 52.0)
        syncManager.queueAndSend(1L, payload, bypassInterval = true)

        verify { dbHelper.incrementRetryCount(42L, "4xx: 400") }
        verify(exactly = 0) { dbHelper.removeFromQueueByLocationId(any()) }
    }

    // --- queueAndSend: auth headers and HTTP method ---

    @Test
    fun `queueAndSend passes auth headers and http method`() = scope.runTest {
        val headers = mapOf("Authorization" to "Bearer tok123")
        syncManager.updateConfig(
            endpoint = "https://example.com",
            syncIntervalSeconds = 0,
            retryIntervalSeconds = 30,
            isOfflineMode = false,
            syncCondition = "any",
            syncSsid = "",
            authHeaders = headers,
            httpMethod = "GET"
        )

        coEvery { networkMonitor.isNetworkAvailable() } returns true
        coEvery { networkManager.sendToEndpoint(any(), any(), any(), any()) } returns BatchResult.Success

        syncManager.queueAndSend(1L, JSONObject().put("lat", 52.0))

        coVerify { networkManager.sendToEndpoint(any(), any(), headers, "GET") }
    }

    @Test
    fun `a send during a server change never carries the old server's credentials to the new one`() = scope.runTest {
        fun switchTo(host: String) = syncManager.updateConfig(
            "https://$host", 0, 30, isOfflineMode = false, syncCondition = "any", syncSsid = "", authHeaders = mapOf("host" to host)
        )
        every { networkMonitor.isNetworkAvailable() } returns true
        var sends = 0
        val mixed = mutableListOf<String>()
        coEvery { networkManager.sendToEndpoint(any(), any(), any(), any(), any()) } answers {
            sends++
            val host = thirdArg<Map<String, String>>()["host"]
            if (secondArg<String>() != "https://$host") mixed += "$host to ${secondArg<String>()}"
            BatchResult.Success
        }
        switchTo("a.example")
        val done = AtomicBoolean()
        val switching = thread(isDaemon = true) { while (!done.get()) { switchTo("b.example"); switchTo("a.example") } }

        repeat(1000) { syncManager.queueAndSend(1L, JSONObject()) }
        done.set(true)
        switching.join()

        assertEquals(1000, sends)
        assertEquals(emptyList<String>(), mixed)
    }

    // --- queueAndSend: successful sync updates lastSuccessfulSyncTime ---

    @Test
    fun `queueAndSend sets lastSuccessfulSyncTime on success`() = scope.runTest {
        syncManager.updateConfig(
            endpoint = "https://example.com",
            syncIntervalSeconds = 0,
            retryIntervalSeconds = 30,
            isOfflineMode = false,
            syncCondition = "any",
            syncSsid = "",
            authHeaders = emptyMap()
        )

        coEvery { networkMonitor.isNetworkAvailable() } returns true
        coEvery { networkManager.sendToEndpoint(any(), any(), any(), any()) } returns BatchResult.Success

        assertEquals(0L, syncManager.lastSuccessfulSyncTime)

        syncManager.queueAndSend(1L, JSONObject().put("lat", 52.0))

        assertTrue(syncManager.lastSuccessfulSyncTime > 0)
    }

    @Test
    fun `queueAndSend records the success where the bridge reads it and clears a stale error`() = scope.runTest {
        SyncState.reset()
        SyncState.recordError("HTTP 401 Unauthorized")
        syncManager.updateConfig(
            endpoint = "https://example.com",
            syncIntervalSeconds = 0,
            retryIntervalSeconds = 30,
            isOfflineMode = false,
            syncCondition = "any",
            syncSsid = "",
            authHeaders = emptyMap()
        )
        coEvery { networkMonitor.isNetworkAvailable() } returns true
        coEvery { networkManager.sendToEndpoint(any(), any(), any(), any()) } returns BatchResult.Success

        syncManager.queueAndSend(1L, JSONObject().put("lat", 52.0))

        assertEquals(syncManager.lastSuccessfulSyncTime, SyncState.lastSuccessTime)
        assertEquals("", SyncState.lastSyncError)
        SyncState.reset()
    }

    // --- manualFlush ---

    @Test
    fun `manualFlush does nothing when endpoint is blank`() = scope.runTest {
        syncManager.updateConfig(
            endpoint = "",
            syncIntervalSeconds = 0,
            retryIntervalSeconds = 30,
            isOfflineMode = false,
            syncCondition = "any",
            syncSsid = "",
            authHeaders = emptyMap()
        )

        syncManager.manualFlush()

        verify(exactly = 0) { dbHelper.getQueuedLocations(any()) }
    }

    @Test
    fun `manualFlush processes queue when endpoint set`() = scope.runTest {
        syncManager.updateConfig(
            endpoint = "https://example.com",
            syncIntervalSeconds = 0,
            retryIntervalSeconds = 30,
            isOfflineMode = false,
            syncCondition = "any",
            syncSsid = "",
            authHeaders = emptyMap()
        )

        val queued = listOf(
            QueuedLocation(1L, 100L, """{"lat":52.0}""", 0)
        )
        every { dbHelper.getQueuedLocations(50) } returnsMany listOf(queued, emptyList())
        coEvery { networkManager.sendToEndpoint(any(), any(), any(), any()) } returns BatchResult.Success

        syncManager.manualFlush()

        coVerify { networkManager.sendToEndpoint(any(), "https://example.com", any(), any()) }
        verify { dbHelper.removeBatchFromQueue(listOf(1L)) }
    }

    @Test
    fun `syncQueue stops fetching batches when all sends fail`() = scope.runTest {
        syncManager.updateConfig(
            endpoint = "https://example.com",
            syncIntervalSeconds = 0,
            retryIntervalSeconds = 30,
            isOfflineMode = false,
            syncCondition = "any",
            syncSsid = "",
            authHeaders = emptyMap()
        )

        val item = QueuedLocation(1L, 100L, """{"lat":52.0}""", 0)
        // A failed row stays at the head of the queue
        every { dbHelper.getQueuedLocations(50) } returns listOf(item)
        coEvery { networkManager.sendToEndpoint(any(), any(), any(), any()) } returns BatchResult.ClientError(400)

        syncManager.manualFlush()

        verify(exactly = 1) { dbHelper.getQueuedLocations(50) }
        coVerify(exactly = 1) { networkManager.sendToEndpoint(any(), any(), any(), any()) }
    }

    // --- getCachedQueuedCount ---

    @Test
    fun `getCachedQueuedCount returns db count`() {
        every { dbHelper.getQueuedCount() } returns 42
        assertEquals(42, syncManager.getCachedQueuedCount())
    }

    @Test
    fun `invalidateQueueCache causes fresh db read`() {
        var callCount = 0
        every { dbHelper.getQueuedCount() } answers { callCount++; callCount * 10 }

        val first = syncManager.getCachedQueuedCount()
        assertEquals(10, first)

        syncManager.invalidateQueueCache()
        val second = syncManager.getCachedQueuedCount()
        assertEquals(20, second)
    }

    // --- Batch limit and chunks ---

    @Test
    fun `points recorded during a pass cannot keep it running forever`() = scope.runTest {
        syncManager.updateConfig(
            endpoint = "https://example.com",
            syncIntervalSeconds = 0,
            retryIntervalSeconds = 30,
            isOfflineMode = false,
            syncCondition = "any",
            syncSsid = "",
            authHeaders = emptyMap()
        )

        // Empty when the pass starts, then every fetch finds a new point
        var nextId = 0L
        every { dbHelper.getQueuedLocations(50) } answers { listOf(QueuedLocation(++nextId, nextId + 100, """{"lat":52.0}""", 0)) }
        coEvery { networkManager.sendToEndpoint(any(), any(), any(), any()) } returns BatchResult.Success

        syncManager.manualFlush()

        verify(exactly = 10) { dbHelper.getQueuedLocations(50) }
    }

    /** [onPost] runs before each post succeeds and gets its number. */
    private fun postsSucceed(onPost: (Int) -> Unit) {
        var posts = 0
        coEvery { networkManager.sendToEndpoint(any(), any(), any(), any(), any()) } answers {
            onPost(++posts)
            BatchResult.Success
        }
    }

    private fun configureOnWifi(endpoint: String = "https://example.com", isOfflineMode: Boolean = false) {
        syncManager.updateConfig(
            endpoint = endpoint,
            syncIntervalSeconds = 900,
            retryIntervalSeconds = 30,
            isOfflineMode = isOfflineMode,
            syncCondition = "wifi_any",
            syncSsid = "",
            authHeaders = emptyMap()
        )
    }

    private fun leaveWifiAfter(posts: Int) {
        every { networkMonitor.isNetworkAvailable() } returns true
        every { networkMonitor.isUnmeteredConnection() } returns true
        postsSucceed { if (it == posts) every { networkMonitor.isUnmeteredConnection() } returns false }
    }

    @Test
    fun `one pass sends the whole queue, so a short time online is enough after days offline`() = scope.runTest {
        configureOnWifi()
        fakeQueue(1_200)
        postsSucceed { }

        syncManager.manualFlush()

        assertEquals(0, dbHelper.getQueuedCount())
    }

    @Test
    fun `an automatic pass stops when the phone leaves the Wi-Fi it may sync on`() = scope.runTest {
        configureOnWifi()
        fakeQueue(120)
        leaveWifiAfter(posts = 50)

        syncManager.manualFlush(userAsked = false)

        assertEquals(70, dbHelper.getQueuedCount())
    }

    @Test
    fun `Sync now sends on after the phone leaves the Wi-Fi, since the user asked for it`() = scope.runTest {
        configureOnWifi()
        fakeQueue(120)
        leaveWifiAfter(posts = 50)

        syncManager.manualFlush()

        assertEquals(0, dbHelper.getQueuedCount())
    }

    @Test
    fun `Sync now stops when the user enters another server`() = scope.runTest {
        configureOnWifi()
        fakeQueue(120)
        postsSucceed { if (it == 50) configureOnWifi(endpoint = "https://other.example") }

        syncManager.manualFlush()

        assertEquals(70, dbHelper.getQueuedCount())
    }

    @Test
    fun `Sync first empties the queue although offline mode is on right after it starts`() = scope.runTest {
        configureOnWifi()
        fakeQueue(120)
        postsSucceed { if (it == 50) configureOnWifi(isOfflineMode = true) }

        syncManager.manualFlush()

        assertEquals(0, dbHelper.getQueuedCount())
    }

    @Test
    fun `on a flaky connection every point is tried once, however many failed before it`() = scope.runTest {
        configureOnWifi()
        fakeQueue(1_200)
        var posts = 0
        coEvery { networkManager.sendToEndpoint(any(), any(), any(), any(), any()) } answers {
            if (++posts % 10 == 0) BatchResult.NetworkError else BatchResult.Success
        }

        syncManager.manualFlush()

        assertEquals(1_200, posts)
        assertEquals(120, dbHelper.getQueuedCount())
    }

    private fun returnToWifi() {
        every { networkMonitor.isUnmeteredConnection() } returns true
        connection.value = NetworkMonitor.Connection(validated = true, unmetered = true, ssid = "", transports = emptySet())
    }

    @Test
    fun `a periodic upload cut off by leaving the Wi-Fi goes on when the phone is back`() = scope.runTest {
        configureOnWifi()
        fakeQueue(120)
        leaveWifiAfter(posts = 50)
        syncManager.startPeriodicSync()
        advanceTimeBy(901_000)
        assertEquals(70, dbHelper.getQueuedCount())

        returnToWifi()
        advanceTimeBy(7_000)

        assertEquals(0, dbHelper.getQueuedCount())
        syncManager.stopPeriodicSync()
    }

    @Test
    fun `an automatic flush cut off by leaving the Wi-Fi goes on when the phone is back`() = scope.runTest {
        configureOnWifi()
        fakeQueue(120)
        leaveWifiAfter(posts = 50)
        syncManager.startPeriodicSync()
        syncManager.manualFlush(userAsked = false)
        assertEquals(70, dbHelper.getQueuedCount())

        returnToWifi()
        advanceTimeBy(7_000)

        assertEquals(0, dbHelper.getQueuedCount())
        syncManager.stopPeriodicSync()
    }

    @Test
    fun `a settings save during an upload sends the rest soon, not after a whole interval`() = scope.runTest {
        configureOnWifi()
        fakeQueue(120)
        every { networkMonitor.isNetworkAvailable() } returns true
        returnToWifi()
        coEvery { networkManager.sendToEndpoint(any(), any(), any(), any(), any()) } coAnswers { delay(1_000); BatchResult.Success }
        syncManager.startPeriodicSync()
        advanceTimeBy(903_500)
        assertTrue(dbHelper.getQueuedCount() in 1..119)

        syncManager.stopPeriodicSync()
        syncManager.startPeriodicSync()
        advanceTimeBy(30_000)

        assertEquals(0, dbHelper.getQueuedCount())
        syncManager.stopPeriodicSync()
    }

    @Test
    fun `syncQueue sends all items across chunked groups`() = scope.runTest {
        syncManager.updateConfig(
            endpoint = "https://example.com",
            syncIntervalSeconds = 0,
            retryIntervalSeconds = 30,
            isOfflineMode = false,
            syncCondition = "any",
            syncSsid = "",
            authHeaders = emptyMap()
        )

        // Chunks of 10, 10 and 5
        val items = (1L..25L).map { QueuedLocation(it, it + 100, """{"lat":52.0}""", 0) }
        every { dbHelper.getQueuedLocations(50) } returnsMany listOf(items, emptyList())
        coEvery { networkManager.sendToEndpoint(any(), any(), any(), any()) } returns BatchResult.Success

        syncManager.manualFlush()

        coVerify(exactly = 25) { networkManager.sendToEndpoint(any(), any(), any(), any()) }
        verify(exactly = 3) { dbHelper.removeBatchFromQueue(any()) }
    }

    // --- Consecutive failures ---

    @Test
    fun `periodic sync increments consecutiveFailures on each failure`() = scope.runTest {
        syncManager.updateConfig(
            endpoint = "https://example.com",
            syncIntervalSeconds = 1,
            retryIntervalSeconds = 1,
            isOfflineMode = false,
            syncCondition = "any",
            syncSsid = "",
            authHeaders = emptyMap()
        )

        coEvery { networkMonitor.isNetworkAvailable() } returns true
        every { dbHelper.getQueuedCount() } returns 5
        // Rows are queued but none can be fetched, so the count never drops and every pass fails
        every { dbHelper.getQueuedLocations(50) } returns emptyList()

        syncManager.startPeriodicSync()

        // Ticks at 1 s and 31 s; the 60 s backoff ends at 91 s
        advanceTimeBy(90_500)

        assertEquals(2, getField("consecutiveFailures"))
        syncManager.stopPeriodicSync()
    }

    @Test
    fun `starting periodic sync counts failures from zero, as a new service would`() = scope.runTest {
        setField("consecutiveFailures", 5)

        syncManager.startPeriodicSync()

        assertEquals(0, getField("consecutiveFailures"))
        syncManager.stopPeriodicSync()
    }

    @Test
    fun `periodic sync sends error event after 3 consecutive failures`() = scope.runTest {
        mockkObject(LocationServiceModule.Companion)
        every { LocationServiceModule.sendSyncErrorEvent(any(), any()) } returns true

        syncManager.updateConfig(
            endpoint = "https://example.com",
            syncIntervalSeconds = 1,
            retryIntervalSeconds = 1,
            isOfflineMode = false,
            syncCondition = "any",
            syncSsid = "",
            authHeaders = emptyMap()
        )

        coEvery { networkMonitor.isNetworkAvailable() } returns true
        every { dbHelper.getQueuedCount() } returns 5
        every { dbHelper.getQueuedLocations(50) } returns emptyList()

        syncManager.startPeriodicSync()

        // The third tick lands at 1 + 30 + 60 s and its failure sends the error event
        advanceTimeBy(93_500)

        verify(atLeast = 1) {
            LocationServiceModule.sendSyncErrorEvent(match { it.contains("3 consecutive") }, 5)
        }
        syncManager.stopPeriodicSync()
        unmockkObject(LocationServiceModule.Companion)
    }

    @Test
    fun `periodic sync does not send error event before 3 failures`() = scope.runTest {
        mockkObject(LocationServiceModule.Companion)
        every { LocationServiceModule.sendSyncErrorEvent(any(), any()) } returns true

        syncManager.updateConfig(
            endpoint = "https://example.com",
            syncIntervalSeconds = 1,
            retryIntervalSeconds = 1,
            isOfflineMode = false,
            syncCondition = "any",
            syncSsid = "",
            authHeaders = emptyMap()
        )

        coEvery { networkMonitor.isNetworkAvailable() } returns true
        every { dbHelper.getQueuedCount() } returns 5
        every { dbHelper.getQueuedLocations(50) } returns emptyList()

        syncManager.startPeriodicSync()

        // Two ticks; the error event needs a third at 91 s
        advanceTimeBy(90_500)

        verify(exactly = 0) { LocationServiceModule.sendSyncErrorEvent(any(), any()) }
        syncManager.stopPeriodicSync()
        unmockkObject(LocationServiceModule.Companion)
    }

    @Test
    fun `periodic sync resets consecutiveFailures on success`() = scope.runTest {
        setField("consecutiveFailures", 5)

        syncManager.updateConfig(
            endpoint = "https://example.com",
            syncIntervalSeconds = 1,
            retryIntervalSeconds = 1,
            isOfflineMode = false,
            syncCondition = "any",
            syncSsid = "",
            authHeaders = emptyMap()
        )

        coEvery { networkMonitor.isNetworkAvailable() } returns true
        // Simulate successful sync: queue count drops to 0 after processing
        var queuedCount = 3
        every { dbHelper.getQueuedCount() } answers { queuedCount }
        every { dbHelper.getQueuedLocations(50) } returnsMany listOf(
            listOf(QueuedLocation(1L, 100L, """{"lat":52.0}""", 0)),
            emptyList()
        )
        coEvery { networkManager.sendToEndpoint(any(), any(), any(), any()) } returns BatchResult.Success
        every { dbHelper.removeBatchFromQueue(any()) } answers { queuedCount = 0 }

        syncManager.startPeriodicSync()
        advanceTimeBy(2_000)

        assertEquals(0, getField("consecutiveFailures"))
        syncManager.stopPeriodicSync()
    }

    // --- Periodic sync ---

    @Test
    fun `startPeriodicSync triggers sync at configured interval`() = scope.runTest {
        syncManager.updateConfig(
            endpoint = "https://example.com",
            syncIntervalSeconds = 60,
            retryIntervalSeconds = 30,
            isOfflineMode = false,
            syncCondition = "any",
            syncSsid = "",
            authHeaders = emptyMap()
        )

        coEvery { networkMonitor.isNetworkAvailable() } returns true
        var queuedCount = 3
        every { dbHelper.getQueuedCount() } answers { queuedCount }
        every { dbHelper.getQueuedLocations(50) } returnsMany listOf(
            listOf(QueuedLocation(1L, 100L, """{"lat":52.0}""", 0)),
            emptyList()
        )
        coEvery { networkManager.sendToEndpoint(any(), any(), any(), any()) } returns BatchResult.Success
        every { dbHelper.removeBatchFromQueue(any()) } answers { queuedCount = 0 }

        syncManager.startPeriodicSync()

        advanceTimeBy(30_000)
        coVerify(exactly = 0) { networkManager.sendToEndpoint(any(), any(), any(), any()) }

        advanceTimeBy(31_000)
        coVerify(atLeast = 1) { networkManager.sendToEndpoint(any(), any(), any(), any()) }
        syncManager.stopPeriodicSync()
    }

    @Test
    fun `Colota Server runs on its own loop, at least a minute apart, without an endpoint and only while sync is allowed`() =
        scope.runTest {
            val colota = mockk<ColotaUploads>(relaxed = true) { every { paired() } returns true }
            val manager = SyncManager(dbHelper, networkManager, networkMonitor, scope, colota)
            // Instant sync, whose endpoint loop ticks every 30 s
            manager.updateConfig("", 0, 30, isOfflineMode = false, syncCondition = "wifi_any", syncSsid = "", authHeaders = emptyMap())
            every { networkMonitor.isNetworkAvailable() } returns true
            every { networkMonitor.isUnmeteredConnection() } returns false
            manager.startPeriodicSync()
            advanceTimeBy(67_000)
            coVerify(exactly = 0) { colota.run(any(), any()) }
            coVerify(exactly = 0) { colota.started() }

            // No connection change is reported, so the next tick has to find it
            every { networkMonitor.isUnmeteredConnection() } returns true
            advanceTimeBy(52_000)
            coVerify(exactly = 0) { colota.run(any(), any()) }
            advanceTimeBy(2_000)
            coVerify(exactly = 1) { colota.run(userAsked = false) }
            manager.stopPeriodicSync()
            advanceTimeBy(600_000)
            coVerify(exactly = 1) { colota.run(any(), any()) }
        }

    @Test
    fun `the Colota loop tells the server at once that tracking started, before its first pass`() =
        scope.runTest {
            val colota = mockk<ColotaUploads>(relaxed = true) { every { paired() } returns true }
            val manager = SyncManager(dbHelper, networkManager, networkMonitor, scope, colota)
            manager.updateConfig(
                "", 0, 900, isOfflineMode = false, syncCondition = "any", syncSsid = "", authHeaders = emptyMap()
            )
            every { networkMonitor.isNetworkAvailable() } returns true
            manager.startPeriodicSync()
            advanceTimeBy(1_000)
            coVerify(exactly = 1) { colota.started() }
            coVerify(exactly = 0) { colota.run(any(), any()) }
            manager.stopPeriodicSync()
        }

    @Test
    fun `a Colota pass that never ends doesn't hold the endpoint`() =
        scope.runTest {
            val colota = mockk<ColotaUploads> { every { paired() } returns true }
            coEvery { colota.started() } just Runs
            coEvery { colota.run(any(), any()) } coAnswers { awaitCancellation() }
            val manager = SyncManager(dbHelper, networkManager, networkMonitor, scope, colota)
            manager.updateConfig(
                "https://example.com", 0, 30, isOfflineMode = false, syncCondition = "any", syncSsid = "",
                authHeaders = emptyMap()
            )
            every { networkMonitor.isNetworkAvailable() } returns true
            every { dbHelper.getQueuedCount() } returns 1
            every { dbHelper.getQueuedLocations(50) } returns listOf(QueuedLocation(1L, 100L, """{"lat":52.0}""", 0))
            manager.startPeriodicSync()
            // A Colota pass that never ends from the first minute on; the endpoint keeps trying and backs off.
            advanceTimeBy(20 * 60_000L)
            coVerify(atLeast = 4) { networkManager.sendToEndpoint(any(), any(), any(), any(), any()) }
            manager.stopPeriodicSync()
        }

    @Test
    fun `an endpoint backoff doesn't hold Colota Server`() = scope.runTest {
        val colota = mockk<ColotaUploads>(relaxed = true) { every { paired() } returns true }
        val manager = SyncManager(dbHelper, networkManager, networkMonitor, scope, colota)
        manager.updateConfig(
            "https://example.com", 0, 30, isOfflineMode = false, syncCondition = "any", syncSsid = "",
            authHeaders = emptyMap()
        )
        every { networkMonitor.isNetworkAvailable() } returns true
        every { dbHelper.getQueuedCount() } returns 1
        every { dbHelper.getQueuedLocations(50) } returns listOf(QueuedLocation(1L, 100L, """{"lat":52.0}""", 0))
        manager.startPeriodicSync()
        // The endpoint fails every time, so its loop soon waits 15 minutes between tries.
        advanceTimeBy(20 * 60_000L + 1)
        coVerify(exactly = 20) { colota.run(userAsked = false) }
        manager.stopPeriodicSync()
    }

    @Test
    fun `a live link runs every minute whatever the sync condition, sends nothing in offline mode and stops with tracking`() =
        scope.runTest {
            val colota = mockk<ColotaUploads>(relaxed = true) { every { paired() } returns true }
            val live = mockk<LiveSharing>(relaxed = true)
            val manager = SyncManager(dbHelper, networkManager, networkMonitor, scope, colota, live = live)
            // Wi-Fi only on mobile data, with an hour between syncs.
            manager.updateConfig("", 3600, 30, isOfflineMode = false, syncCondition = "wifi_any", syncSsid = "", authHeaders = emptyMap())
            every { networkMonitor.isNetworkAvailable() } returns true
            every { networkMonitor.isUnmeteredConnection() } returns false
            manager.startPeriodicSync()
            advanceTimeBy(59_000)
            coVerify(exactly = 0) { live.run(any()) }
            advanceTimeBy(2_000)
            coVerify(exactly = 1) { live.run(online = true) }

            manager.updateConfig("", 3600, 30, isOfflineMode = true, syncCondition = "wifi_any", syncSsid = "", authHeaders = emptyMap())
            advanceTimeBy(60_000)
            coVerify(exactly = 1) { live.run(online = false) }
            manager.stopPeriodicSync()
            advanceTimeBy(600_000)
            coVerify(exactly = 2) { live.run(any()) }
        }

    @Test
    fun `an unpaired phone starts neither the Colota nor the live loop, since both need the account`() = scope.runTest {
        val colota = mockk<ColotaUploads>(relaxed = true) { every { paired() } returns false }
        val live = mockk<LiveSharing>(relaxed = true)
        val manager = SyncManager(dbHelper, networkManager, networkMonitor, scope, colota, live = live)
        manager.updateConfig("", 0, 30, isOfflineMode = false, syncCondition = "any", syncSsid = "", authHeaders = emptyMap())
        every { networkMonitor.isNetworkAvailable() } returns true
        manager.startPeriodicSync()
        advanceTimeBy(600_000)
        verify(exactly = 1) { colota.paired() }
        coVerify(exactly = 0) { colota.run(any(), any()) }
        coVerify(exactly = 0) { live.run(any()) }
        manager.stopPeriodicSync()
    }

    @Test
    fun `Sync now runs Colota Server as the user asked, except in offline mode`() = scope.runTest {
        val colota = mockk<ColotaUploads>(relaxed = true)
        val manager = SyncManager(dbHelper, networkManager, networkMonitor, scope, colota)
        manager.updateConfig("", 0, 30, isOfflineMode = true, syncCondition = "any", syncSsid = "", authHeaders = emptyMap())
        manager.syncColotaNow()
        coVerify(exactly = 0) { colota.run(any(), any()) }

        manager.updateConfig("", 0, 30, isOfflineMode = false, syncCondition = "any", syncSsid = "", authHeaders = emptyMap())
        manager.syncColotaNow()
        coVerify(exactly = 1) { colota.run(userAsked = true) }
    }

    @Test
    fun `startPeriodicSync skips sync when offline`() = scope.runTest {
        syncManager.updateConfig(
            endpoint = "https://example.com",
            syncIntervalSeconds = 1,
            retryIntervalSeconds = 1,
            isOfflineMode = true,
            syncCondition = "any",
            syncSsid = "",
            authHeaders = emptyMap()
        )

        every { dbHelper.getQueuedCount() } returns 5

        syncManager.startPeriodicSync()
        advanceTimeBy(5_000)

        coVerify(exactly = 0) { networkManager.sendToEndpoint(any(), any(), any(), any()) }
        syncManager.stopPeriodicSync()
    }

    @Test
    fun `startPeriodicSync skips sync when no network`() = scope.runTest {
        syncManager.updateConfig(
            endpoint = "https://example.com",
            syncIntervalSeconds = 1,
            retryIntervalSeconds = 1,
            isOfflineMode = false,
            syncCondition = "any",
            syncSsid = "",
            authHeaders = emptyMap()
        )

        coEvery { networkMonitor.isNetworkAvailable() } returns false
        every { dbHelper.getQueuedCount() } returns 5

        syncManager.startPeriodicSync()
        advanceTimeBy(5_000)

        coVerify(exactly = 0) { networkManager.sendToEndpoint(any(), any(), any(), any()) }
        syncManager.stopPeriodicSync()
    }

    @Test
    fun `startPeriodicSync logs the tick the network gate swallows`() = scope.runTest {
        syncManager.updateConfig(
            endpoint = "https://example.com",
            syncIntervalSeconds = 1,
            retryIntervalSeconds = 1,
            isOfflineMode = false,
            syncCondition = "any",
            syncSsid = "",
            authHeaders = emptyMap()
        )

        coEvery { networkMonitor.isNetworkAvailable() } returns false
        every { dbHelper.getQueuedCount() } returns 5

        syncManager.startPeriodicSync()
        advanceTimeBy(1_500)

        verify(atLeast = 1) { AppLogger.d("SyncManager", "Sync tick: queue=5 allowed=false") }
        syncManager.stopPeriodicSync()
    }

    @Test
    fun `startPeriodicSync logs an idle periodic tick so a missing line means the timer stalled`() = scope.runTest {
        syncManager.updateConfig(
            endpoint = "https://example.com",
            syncIntervalSeconds = 1,
            retryIntervalSeconds = 1,
            isOfflineMode = false,
            syncCondition = "any",
            syncSsid = "",
            authHeaders = emptyMap()
        )

        coEvery { networkMonitor.isNetworkAvailable() } returns true
        every { dbHelper.getQueuedCount() } returns 0

        syncManager.startPeriodicSync()
        advanceTimeBy(1_500)

        verify(atLeast = 1) { AppLogger.d("SyncManager", "Sync tick: queue=0 allowed=true") }
        syncManager.stopPeriodicSync()
    }

    @Test
    fun `startPeriodicSync stays silent on an idle instant-mode tick`() = scope.runTest {
        syncManager.updateConfig(
            endpoint = "https://example.com",
            syncIntervalSeconds = 0,
            retryIntervalSeconds = 1,
            isOfflineMode = false,
            syncCondition = "any",
            syncSsid = "",
            authHeaders = emptyMap()
        )

        coEvery { networkMonitor.isNetworkAvailable() } returns true
        every { dbHelper.getQueuedCount() } returns 0

        syncManager.startPeriodicSync()
        advanceTimeBy(65_000)

        verify(exactly = 0) { AppLogger.d("SyncManager", match { it.startsWith("Sync tick") }) }
        syncManager.stopPeriodicSync()
    }

    @Test
    fun `stopPeriodicSync prevents further syncs after cancellation`() = scope.runTest {
        syncManager.updateConfig(
            endpoint = "https://example.com",
            syncIntervalSeconds = 1,
            retryIntervalSeconds = 1,
            isOfflineMode = false,
            syncCondition = "any",
            syncSsid = "",
            authHeaders = emptyMap()
        )

        coEvery { networkMonitor.isNetworkAvailable() } returns true
        every { dbHelper.getQueuedCount() } returns 5
        every { dbHelper.getQueuedLocations(50) } returns emptyList()

        syncManager.startPeriodicSync()
        syncManager.stopPeriodicSync()

        advanceTimeBy(10_000)

        verify(exactly = 0) { dbHelper.getQueuedLocations(any()) }
    }

    // --- The connection comes back after a missed tick ---

    private fun goOnline(vpn: Boolean = false) {
        every { networkMonitor.isNetworkAvailable() } returns true
        every { networkMonitor.isVpnConnected() } returns vpn
        connection.value = NetworkMonitor.Connection(
            validated = true, unmetered = false, ssid = "",
            transports = if (vpn) setOf(CELLULAR, VPN) else setOf(CELLULAR)
        )
    }

    private fun goOffline() {
        every { networkMonitor.isNetworkAvailable() } returns false
        every { networkMonitor.isVpnConnected() } returns false
        connection.value = null
    }

    @Test
    fun `a tick missed offline runs once the network is back, then a full interval follows`() = scope.runTest {
        val manager = startPeriodicSyncOnVirtualClock(900)
        goOffline()
        advanceTimeBy(1_000_000)
        assertEquals("the tick at 900 s found no network", 1, ticks)

        goOnline()
        advanceTimeBy(5_000)
        assertEquals("the connection has not settled yet", 1, ticks)
        advanceTimeBy(2_000)
        assertEquals(2, ticks)
        advanceTimeBy(890_000)
        assertEquals("the interval counts from the tick that ran", 2, ticks)
        advanceTimeBy(10_000)
        assertEquals(3, ticks)
        manager.stopPeriodicSync()
    }

    @Test
    fun `a network without the VPN the condition asks for doesn't run the missed tick`() = scope.runTest {
        val manager = startPeriodicSyncOnVirtualClock(900)
        manager.updateConfig(
            "https://example.com", 900, 30, isOfflineMode = false, syncCondition = "vpn", syncSsid = "",
            authHeaders = emptyMap()
        )
        advanceTimeBy(901_000)
        assertEquals(1, ticks)

        goOnline(vpn = false)
        advanceTimeBy(60_000)
        assertEquals(1, ticks)
        goOnline(vpn = true)
        advanceTimeBy(7_000)
        assertEquals(2, ticks)
        manager.stopPeriodicSync()
    }

    @Test
    fun `a connection that drops before it settled doesn't run the missed tick`() = scope.runTest {
        val manager = startPeriodicSyncOnVirtualClock(900)
        goOffline()
        advanceTimeBy(1_000_000)

        goOnline()
        advanceTimeBy(3_000)
        goOffline()
        advanceTimeBy(60_000)
        assertEquals(1, ticks)
        manager.stopPeriodicSync()
    }

    /** A drop while settling may leave "offline" in the network cache, so the wait starts over. */
    @Test
    fun `the settling counts from the last connection change`() = scope.runTest {
        val manager = startPeriodicSyncOnVirtualClock(900)
        goOffline()
        advanceTimeBy(1_000_000)

        goOnline()
        advanceTimeBy(3_000)
        goOffline()
        advanceTimeBy(2_000)
        goOnline()
        advanceTimeBy(5_000)
        assertEquals(1, ticks)
        advanceTimeBy(2_000)
        assertEquals(2, ticks)
        manager.stopPeriodicSync()
    }

    /** Saving a setting restarts the loop, and the user who loosens the condition expects the queue to go out. */
    @Test
    fun `a restart keeps the missed tick`() = scope.runTest {
        val colota = mockk<ColotaUploads>(relaxed = true) { every { paired() } returns true }
        val manager = SyncManager(dbHelper, networkManager, networkMonitor, scope, colota, { scope.testScheduler.currentTime })
        fun configure(condition: String) = manager.updateConfig(
            "https://example.com", 900, 30, isOfflineMode = false, syncCondition = condition, syncSsid = "",
            authHeaders = emptyMap()
        )
        every { AppLogger.d("SyncManager", match { it.startsWith("Sync tick:") }) } answers { ticks += 1 }
        configure("vpn")
        goOnline(vpn = false)
        manager.startPeriodicSync()
        advanceTimeBy(901_000)
        assertEquals(1, ticks)

        manager.stopPeriodicSync()
        configure("any")
        manager.startPeriodicSync()
        advanceTimeBy(7_000)
        assertEquals(2, ticks)
        coVerify(exactly = 1) { colota.run(userAsked = false) }
        manager.stopPeriodicSync()
    }

    @Test
    fun `a connection that comes and goes between two ticks changes nothing`() = scope.runTest {
        val manager = startPeriodicSyncOnVirtualClock(900)
        advanceTimeBy(100_000)
        repeat(5) {
            goOffline()
            advanceTimeBy(10_000)
            goOnline()
            advanceTimeBy(10_000)
        }
        assertEquals(0, ticks)
        advanceTimeBy(701_000)
        assertEquals(1, ticks)
        manager.stopPeriodicSync()
    }

    @Test
    fun `Colota Server's missed pass runs once the network is back`() = scope.runTest {
        val colota = mockk<ColotaUploads>(relaxed = true) { every { paired() } returns true }
        val manager = SyncManager(dbHelper, networkManager, networkMonitor, scope, colota)
        manager.updateConfig(
            "", 900, 30, isOfflineMode = false, syncCondition = "any", syncSsid = "", authHeaders = emptyMap()
        )
        goOffline()
        manager.startPeriodicSync()
        advanceTimeBy(1_000_000)
        coVerify(exactly = 0) { colota.run(any(), any()) }

        goOnline()
        advanceTimeBy(7_000)
        coVerify(exactly = 1) { colota.run(userAsked = false) }
        advanceTimeBy(890_000)
        coVerify(exactly = 1) { colota.run(any(), any()) }
        manager.stopPeriodicSync()
    }

    // --- An upload fails and the connection changes ---

    @Test
    fun `after a failed upload the next connection gets a try`() = scope.runTest {
        val manager = startPeriodicSyncOnVirtualClock(900, queuedCount = 5)
        goOnline()
        advanceTimeBy(905_000)
        assertEquals(1, ticks)

        goOffline()
        advanceTimeBy(20_000)
        goOnline()
        advanceTimeBy(5_000)
        assertEquals(1, ticks)
        advanceTimeBy(2_000)
        assertEquals(2, ticks)
        manager.stopPeriodicSync()
    }

    /** With data off and the tunnel up every upload fails, so the backoff is at 15 minutes when data returns. */
    @Test
    fun `a network returning under the VPN ends a long backoff`() = scope.runTest {
        val manager = startPeriodicSyncOnVirtualClock(60, queuedCount = 5)
        val tunnelOnly = NetworkMonitor.Connection(true, false, "", setOf(VPN))
        connection.value = tunnelOnly
        advanceTimeBy(1_000_000)
        assertEquals("the fourth failure started the long backoff", 4, ticks)

        connection.value = tunnelOnly.copy(transports = setOf(VPN, CELLULAR))
        advanceTimeBy(7_000)
        assertEquals(5, ticks)
        manager.stopPeriodicSync()
    }

    /** A tunnel that is slow to come up must not cost the whole interval, nor a dead server get more than the backoff. */
    @Test
    fun `a failed upload on an unchanged connection is retried after each backoff`() = scope.runTest {
        val manager = startPeriodicSyncOnVirtualClock(3600, queuedCount = 5)
        goOnline()
        advanceTimeBy(3_601_000)
        assertEquals(1, ticks)
        listOf(30, 60, 300, 900, 900).forEachIndexed { i, backoff ->
            advanceTimeBy(backoff * 1000L - 2_000)
            assertEquals("before the ${backoff}s backoff ends", i + 1, ticks)
            advanceTimeBy(2_000)
            assertEquals(i + 2, ticks)
        }
        manager.stopPeriodicSync()
    }

    @Test
    fun `a new connection starts the backoff again`() = scope.runTest {
        val manager = startPeriodicSyncOnVirtualClock(3600, queuedCount = 5)
        goOnline()
        advanceTimeBy(4_100_000)
        assertEquals("in the fourth backoff", 4, ticks)

        goOffline()
        advanceTimeBy(5_000)
        goOnline()
        advanceTimeBy(7_000)
        assertEquals(5, ticks)
        advanceTimeBy(30_000)
        assertEquals(6, ticks)
        manager.stopPeriodicSync()
    }

    @Test
    fun `an upload cut off after some rows goes on with the next connection`() = scope.runTest {
        val manager = startPeriodicSyncOnVirtualClock(900)
        val rows = (1L..20L).map { QueuedLocation(it, 100 + it, """{"lat":52.0}""", 0) }
        every { dbHelper.getQueuedLocations(50) } returns rows
        every { dbHelper.getQueuedCount() } returnsMany listOf(20, 20, 10)
        var sent = 0
        coEvery { networkManager.sendToEndpoint(any(), any(), any(), any(), any()) } answers {
            if (++sent <= 10) BatchResult.Success else BatchResult.NetworkError
        }
        goOnline()
        advanceTimeBy(901_000)
        assertEquals(20, sent)

        goOffline()
        advanceTimeBy(20_000)
        goOnline()
        advanceTimeBy(7_000)
        assertEquals(2, ticks)
        manager.stopPeriodicSync()
    }

    /** The wait grows, or rows the server always answers with a 500 would turn a long interval into 30 s. */
    @Test
    fun `an upload cut off after some rows goes on after the backoff, not an interval later`() = scope.runTest {
        val manager = startPeriodicSyncOnVirtualClock(900)
        fakeQueue(40)
        var requests = 0
        coEvery { networkManager.sendToEndpoint(any(), any(), any(), any(), any()) } answers {
            if (requests++ % 20 < 10) BatchResult.Success else BatchResult.NetworkError
        }
        goOnline()
        advanceTimeBy(901_000)
        assertEquals("10 rows sent, then a group that failed", 20, requests)

        advanceTimeBy(28_000)
        assertEquals(20, requests)
        advanceTimeBy(2_000)
        assertEquals(40, requests)
        advanceTimeBy(58_000)
        assertEquals(40, requests)
        advanceTimeBy(2_000)
        assertEquals(60, requests)
        assertEquals(10, dbHelper.getQueuedCount())
        manager.stopPeriodicSync()
    }

    @Test
    fun `an upload cut off after some rows never waits longer than the interval`() = scope.runTest {
        val manager = startPeriodicSyncOnVirtualClock(10)
        fakeQueue(100)
        var requests = 0
        coEvery { networkManager.sendToEndpoint(any(), any(), any(), any(), any()) } answers {
            if (requests++ % 20 < 10) BatchResult.Success else BatchResult.NetworkError
        }
        goOnline()
        advanceTimeBy(11_000)
        assertEquals(20, requests)

        advanceTimeBy(40_000)
        assertEquals(100, requests)
        manager.stopPeriodicSync()
    }

    @Test
    fun `an upload the server rate limits goes on when that wait ends`() = scope.runTest {
        val manager = startPeriodicSyncOnVirtualClock(900)
        fakeQueue(30)
        var requests = 0
        coEvery { networkManager.sendToEndpoint(any(), any(), any(), any(), any()) } answers {
            if (++requests == 20) BatchResult.RateLimited(120) else BatchResult.Success
        }
        goOnline()
        advanceTimeBy(901_000)
        assertEquals(20, requests)

        advanceTimeBy(118_000)
        assertEquals(20, requests)
        advanceTimeBy(2_000)
        assertEquals(0, dbHelper.getQueuedCount())
        manager.stopPeriodicSync()
    }

    @Test
    fun `an upload rate limited again and again keeps to the wait the server asks for`() = scope.runTest {
        val manager = startPeriodicSyncOnVirtualClock(3600)
        fakeQueue(100)
        var requests = 0
        coEvery { networkManager.sendToEndpoint(any(), any(), any(), any(), any()) } answers {
            if (++requests % 10 == 0) BatchResult.RateLimited(60) else BatchResult.Success
        }
        goOnline()
        advanceTimeBy(3_601_000)
        assertEquals(10, requests)

        repeat(4) { round ->
            advanceTimeBy(58_000)
            assertEquals(10 * (round + 1), requests)
            advanceTimeBy(2_000)
            assertEquals(10 * (round + 2), requests)
        }
        manager.stopPeriodicSync()
    }

    /** One stretch of bad points must not hold the good ones behind it for an interval. */
    @Test
    fun `points behind a refused batch go out 30 s later`() = scope.runTest {
        val manager = startPeriodicSyncOnVirtualClock(900)
        fakeQueue(150)
        var requests = 0
        coEvery { networkManager.sendToEndpoint(any(), any(), any(), any(), any()) } answers {
            if (++requests in 51..100) BatchResult.ClientError(422) else BatchResult.Success
        }
        goOnline()
        advanceTimeBy(901_000)
        assertEquals(100, dbHelper.getQueuedCount())

        advanceTimeBy(30_000)
        assertEquals(0, dbHelper.getQueuedCount())
        manager.stopPeriodicSync()
    }

    /** Lets 10 rows through, then fails a group of 10, and so on. */
    private fun everySecondGroupFails(): () -> Int {
        var requests = 0
        coEvery { networkManager.sendToEndpoint(any(), any(), any(), any(), any()) } answers {
            if (requests++ % 20 < 10) BatchResult.Success else BatchResult.NetworkError
        }
        return { requests }
    }

    @Test
    fun `the rest of a cut off Sync now goes out 30 s later, not an interval later`() = scope.runTest {
        val manager = startPeriodicSyncOnVirtualClock(900)
        fakeQueue(40)
        val requests = everySecondGroupFails()
        goOnline()
        advanceTimeBy(100_000)
        manager.manualFlush()
        assertEquals(30, dbHelper.getQueuedCount())

        advanceTimeBy(29_000)
        assertEquals(20, requests())
        advanceTimeBy(2_000)
        assertEquals("the retry fails too", 40, requests())
        advanceTimeBy(58_000)
        assertEquals(40, requests())
        advanceTimeBy(2_000)
        assertEquals("the wait grows", 60, requests())
        manager.stopPeriodicSync()
    }

    @Test
    fun `a cut off flush doesn't put off the next tick`() = scope.runTest {
        val manager = startPeriodicSyncOnVirtualClock(60)
        fakeQueue(20)
        everySecondGroupFails()
        goOnline()
        advanceTimeBy(50_000)
        manager.manualFlush(userAsked = false)
        assertEquals(10, dbHelper.getQueuedCount())

        advanceTimeBy(11_000)
        assertEquals(0, dbHelper.getQueuedCount())
        manager.stopPeriodicSync()
    }

    @Test
    fun `a flush the server rate limits, or that meets a running limit, goes on when that wait ends`() = scope.runTest {
        val manager = startPeriodicSyncOnVirtualClock(900)
        fakeQueue(30)
        var requests = 0
        coEvery { networkManager.sendToEndpoint(any(), any(), any(), any(), any()) } answers {
            if (++requests == 20) BatchResult.RateLimited(120) else BatchResult.Success
        }
        goOnline()
        advanceTimeBy(10_000)
        manager.manualFlush()
        advanceTimeBy(119_000)
        assertEquals(20, requests)
        advanceTimeBy(2_000)
        assertEquals(0, dbHelper.getQueuedCount())

        fakeQueue(5)
        SyncState.holdFor(60, scope.testScheduler.currentTime)
        manager.manualFlush(userAsked = false)
        assertEquals(5, dbHelper.getQueuedCount())
        advanceTimeBy(61_000)
        assertEquals(0, dbHelper.getQueuedCount())
        manager.stopPeriodicSync()
    }

    /** The tick waited for the flush and sent the rest, so nothing is left to retry. */
    @Test
    fun `a tick that sends the rest of a cut off flush ends its retry`() = scope.runTest {
        val manager = startPeriodicSyncOnVirtualClock(900)
        fakeQueue(20)
        var requests = 0
        coEvery { networkManager.sendToEndpoint(any(), any(), any(), any(), any()) } coAnswers {
            delay(1_000)
            if (++requests in 11..20) BatchResult.NetworkError else BatchResult.Success
        }
        goOnline()
        advanceTimeBy(899_500)
        launch { manager.manualFlush() }
        advanceTimeBy(5_000)
        assertEquals(0, dbHelper.getQueuedCount())
        assertEquals(1, ticks)

        advanceTimeBy(800_000)
        assertEquals(1, ticks)
        manager.stopPeriodicSync()
    }

    @Test
    fun `a second Sync now that sends the rest starts the backoff again`() = scope.runTest {
        val manager = startPeriodicSyncOnVirtualClock(900)
        fakeQueue(20)
        everySecondGroupFails()
        goOnline()
        advanceTimeBy(10_000)
        manager.manualFlush()
        advanceTimeBy(5_000)
        manager.manualFlush()
        assertEquals(0, dbHelper.getQueuedCount())
        advanceTimeBy(60_000)

        fakeQueue(20)
        everySecondGroupFails()
        manager.manualFlush()
        assertEquals(10, dbHelper.getQueuedCount())
        advanceTimeBy(31_000)
        assertEquals(0, dbHelper.getQueuedCount())
        manager.stopPeriodicSync()
    }

    /** The save may be the fix, so the wait of the server before it doesn't count. */
    @Test
    fun `a settings save after a failed Sync now tries again at once`() = scope.runTest {
        val manager = startPeriodicSyncOnVirtualClock(900)
        fakeQueue(5)
        goOnline()
        advanceTimeBy(901_000)
        assertEquals("the tick failed, its backoff runs", 1, ticks)
        manager.manualFlush()

        manager.stopPeriodicSync()
        manager.startPeriodicSync()
        advanceTimeBy(7_000)
        assertEquals(2, ticks)
        manager.stopPeriodicSync()
    }

    /** The flush outlasts the 6 s after which the restarted loop looks for a due upload, as with a server that times out. */
    @Test
    fun `a new server entered during a flush is tried soon after it`() = scope.runTest {
        configureOnWifi()
        fakeQueue(120)
        every { networkMonitor.isNetworkAvailable() } returns true
        returnToWifi()
        var posts = 0
        coEvery { networkManager.sendToEndpoint(any(), any(), any(), any(), any()) } coAnswers { delay(3_000); posts++; BatchResult.Success }
        syncManager.startPeriodicSync()
        launch { syncManager.manualFlush() }
        advanceTimeBy(500)
        syncManager.stopPeriodicSync()
        configureOnWifi(endpoint = "https://other.example")
        syncManager.startPeriodicSync()
        advanceTimeBy(15_000)
        assertEquals("the flush ended with its batch", 50, posts)

        advanceTimeBy(28_000)
        assertEquals(0, dbHelper.getQueuedCount())
        syncManager.stopPeriodicSync()
    }

    @Test
    fun `a retry interval of 0 from a setup link doesn't spin the loop while nothing may be sent`() = scope.runTest {
        every { dbHelper.getQueuedCount() } returns 5
        var checks = 0
        every { networkMonitor.isNetworkAvailable() } answers {
            // Without a limit a spinning loop never hands the thread back, and the test hangs
            check(++checks < 100) { "the loop runs without a pause" }
            false
        }
        syncManager.updateConfig(
            endpoint = "https://example.com",
            syncIntervalSeconds = 0,
            retryIntervalSeconds = 0,
            isOfflineMode = false,
            syncCondition = "any",
            syncSsid = "",
            authHeaders = emptyMap()
        )

        syncManager.startPeriodicSync()
        advanceTimeBy(10_500)

        assertEquals("one look per second, the shortest retry interval", 10, checks)
        syncManager.stopPeriodicSync()
    }

    @Test
    fun `in instant mode a cut off Sync now doesn't start the retry interval over`() = scope.runTest {
        val manager = SyncManager(dbHelper, networkManager, networkMonitor, scope, clock = { scope.testScheduler.currentTime })
        manager.updateConfig("https://example.com", 0, 300, false, "any", "", emptyMap())
        fakeQueue(20)
        everySecondGroupFails()
        goOnline()
        manager.startPeriodicSync()
        advanceTimeBy(290_000)
        manager.manualFlush()
        assertEquals(10, dbHelper.getQueuedCount())

        advanceTimeBy(11_000)
        assertEquals(0, dbHelper.getQueuedCount())
        manager.stopPeriodicSync()
    }

    /** It would post the rows the server just refused once more. */
    @Test
    fun `a reconnect during a flush starts no second upload behind it`() = scope.runTest {
        val manager = startPeriodicSyncOnVirtualClock(900)
        fakeQueue(20)
        coEvery { networkManager.sendToEndpoint(any(), any(), any(), any(), any()) } coAnswers { delay(5_000); BatchResult.Success }
        advanceTimeBy(10_000)
        goOnline()
        launch { manager.manualFlush(userAsked = false) }
        advanceTimeBy(100_000)

        assertEquals(0, dbHelper.getQueuedCount())
        assertEquals(0, ticks)
        manager.stopPeriodicSync()
    }

    /** Otherwise a phone holding rows its server never takes would post them every 30 s. */
    @Test
    fun `rows refused before wait for the interval`() = scope.runTest {
        val manager = startPeriodicSyncOnVirtualClock(900)
        fakeQueue(110, refusedBefore = 100)
        var requests = 0
        coEvery { networkManager.sendToEndpoint(any(), any(), any(), any(), any()) } answers {
            if (++requests <= 10) BatchResult.Success else BatchResult.ClientError(422)
        }
        goOnline()
        advanceTimeBy(901_000)
        assertEquals(100, dbHelper.getQueuedCount())
        val afterPass = requests

        advanceTimeBy(890_000)
        assertEquals(afterPass, requests)
        manager.stopPeriodicSync()
    }

    /** The cancelled request can block longer than the 6 s the new loop waits before it looks for a due upload. */
    @Test
    fun `a settings save during a slow request doesn't hold the rest for an interval`() = scope.runTest {
        val manager = startPeriodicSyncOnVirtualClock(900)
        fakeQueue(20)
        coEvery { networkManager.sendToEndpoint(any(), any(), any(), any(), any()) } coAnswers {
            withContext(NonCancellable) { delay(10_000) }
            BatchResult.Success
        }
        goOnline()
        advanceTimeBy(901_000)

        manager.stopPeriodicSync()
        manager.startPeriodicSync()
        advanceTimeBy(60_000)
        assertEquals(0, dbHelper.getQueuedCount())
        manager.stopPeriodicSync()
    }

    /** The save may be the fix, such as a corrected token. */
    @Test
    fun `a settings save after a failed upload tries again at once`() = scope.runTest {
        val manager = startPeriodicSyncOnVirtualClock(900, queuedCount = 5)
        goOnline()
        advanceTimeBy(901_000)
        assertEquals(1, ticks)

        manager.stopPeriodicSync()
        manager.startPeriodicSync()
        advanceTimeBy(7_000)
        assertEquals(2, ticks)
        manager.stopPeriodicSync()
    }

    @Test
    fun `a reconnect during a rate limit sends nothing until that wait ends`() = scope.runTest {
        val manager = startPeriodicSyncOnVirtualClock(900, queuedCount = 5)
        goOffline()
        advanceTimeBy(1_000_000)
        SyncState.holdFor(60, scope.testScheduler.currentTime)
        goOnline()
        advanceTimeBy(7_000)
        assertEquals(2, ticks)
        verify(exactly = 0) { dbHelper.getQueuedLocations(any()) }

        advanceTimeBy(52_000)
        verify(exactly = 0) { dbHelper.getQueuedLocations(any()) }
        advanceTimeBy(2_000)
        verify(exactly = 1) { dbHelper.getQueuedLocations(any()) }
        manager.stopPeriodicSync()
    }

    /** The wait counts awake time only, so a phone that slept through its interval has missed no tick yet. */
    @Test
    fun `an upload that came due while the phone slept goes out on reconnect`() = scope.runTest {
        var slept = 0L
        val colota = mockk<ColotaUploads>(relaxed = true) { every { paired() } returns true }
        val manager = SyncManager(
            dbHelper, networkManager, networkMonitor, scope, colota, { scope.testScheduler.currentTime + slept }
        )
        manager.switchInterval(900)
        every { AppLogger.d("SyncManager", match { it.startsWith("Sync tick:") }) } answers { ticks += 1 }
        goOffline()
        manager.startPeriodicSync()
        advanceTimeBy(60_000)

        slept = 3_600_000
        goOnline()
        advanceTimeBy(7_000)
        assertEquals(1, ticks)
        coVerify(exactly = 1) { colota.run(userAsked = false, reconnected = any()) }
        manager.stopPeriodicSync()
    }

    @Test
    fun `an interval change applies while a missed tick waits`() = scope.runTest {
        val manager = startPeriodicSyncOnVirtualClock(900)
        goOffline()
        advanceTimeBy(1_000_000)
        assertEquals(1, ticks)

        manager.switchInterval(60)
        advanceTimeBy(1_000)
        assertEquals(2, ticks)
        manager.stopPeriodicSync()
    }

    @Test
    fun `a failed Colota Server pass runs again on the next connection, past its backoff`() = scope.runTest {
        val colota = mockk<ColotaUploads>(relaxed = true) {
            every { paired() } returns true
            every { willRetry } returns true
            every { holdMs() } returns 900_000
        }
        val manager = SyncManager(dbHelper, networkManager, networkMonitor, scope, colota)
        manager.updateConfig(
            "", 900, 30, isOfflineMode = false, syncCondition = "any", syncSsid = "", authHeaders = emptyMap()
        )
        goOnline()
        manager.startPeriodicSync()
        advanceTimeBy(1_000_000)
        coVerify(exactly = 1) { colota.run(userAsked = false, reconnected = false) }
        coVerify(exactly = 0) { colota.run(userAsked = false, reconnected = true) }

        goOffline()
        // Past the retry at 1800 s, which is refused
        advanceTimeBy(900_000)
        goOnline()
        advanceTimeBy(7_000)
        coVerify(exactly = 1) { colota.run(userAsked = false, reconnected = true) }
        manager.stopPeriodicSync()
    }

    @Test
    fun `a failed Colota Server pass runs again when its backoff ends`() = scope.runTest {
        val colota = mockk<ColotaUploads>(relaxed = true) {
            every { paired() } returns true
            every { willRetry } returnsMany listOf(true, false)
            every { holdMs() } returns 30_000
        }
        val manager = SyncManager(dbHelper, networkManager, networkMonitor, scope, colota)
        manager.updateConfig(
            "", 900, 30, isOfflineMode = false, syncCondition = "any", syncSsid = "", authHeaders = emptyMap()
        )
        goOnline()
        manager.startPeriodicSync()
        advanceTimeBy(929_000)
        coVerify(exactly = 1) { colota.run(any(), any()) }
        advanceTimeBy(2_000)
        coVerify(exactly = 2) { colota.run(any(), any()) }
        advanceTimeBy(890_000)
        coVerify(exactly = 2) { colota.run(any(), any()) }
        manager.stopPeriodicSync()
    }

    @Test
    fun `a settings save during a Colota Server backoff doesn't hold the retry for an interval`() = scope.runTest {
        val colota = mockk<ColotaUploads>(relaxed = true) {
            every { paired() } returns true
            every { willRetry } returns true
            every { holdMs() } returns 30_000
        }
        val manager = SyncManager(dbHelper, networkManager, networkMonitor, scope, colota)
        manager.updateConfig(
            "", 900, 30, isOfflineMode = false, syncCondition = "any", syncSsid = "", authHeaders = emptyMap()
        )
        goOnline()
        manager.startPeriodicSync()
        advanceTimeBy(901_000)
        coVerify(exactly = 1) { colota.run(any(), any()) }

        manager.stopPeriodicSync()
        manager.startPeriodicSync()
        advanceTimeBy(7_000)
        coVerify(exactly = 2) { colota.run(any(), any()) }
        manager.stopPeriodicSync()
    }

    @Test
    fun `the rest of a cut off Sync now to Colota Server goes out when its hold ends, not an interval later`() = scope.runTest {
        val colota = mockk<ColotaUploads>(relaxed = true) {
            every { paired() } returns true
            every { willRetry } returnsMany listOf(true, true, false)
            every { holdMs() } returns 30_000
        }
        val manager = SyncManager(dbHelper, networkManager, networkMonitor, scope, colota)
        manager.updateConfig(
            "", 900, 30, isOfflineMode = false, syncCondition = "any", syncSsid = "", authHeaders = emptyMap()
        )
        goOnline()
        manager.startPeriodicSync()
        advanceTimeBy(100_000)
        manager.syncColotaNow()

        advanceTimeBy(29_000)
        coVerify(exactly = 0) { colota.run(userAsked = false, reconnected = any()) }
        advanceTimeBy(2_000)
        coVerify(exactly = 1) { colota.run(userAsked = false, reconnected = any()) }
        advanceTimeBy(890_000)
        coVerify(exactly = 1) { colota.run(userAsked = false, reconnected = any()) }
        manager.stopPeriodicSync()
    }

    @Test
    fun `a Sync now to Colota Server that sent everything doesn't move the next pass`() = scope.runTest {
        val colota = mockk<ColotaUploads>(relaxed = true) { every { paired() } returns true }
        val manager = SyncManager(dbHelper, networkManager, networkMonitor, scope, colota)
        manager.updateConfig(
            "", 900, 30, isOfflineMode = false, syncCondition = "any", syncSsid = "", authHeaders = emptyMap()
        )
        goOnline()
        manager.startPeriodicSync()
        advanceTimeBy(100_000)
        manager.syncColotaNow()

        advanceTimeBy(799_000)
        coVerify(exactly = 0) { colota.run(userAsked = false, reconnected = any()) }
        advanceTimeBy(2_000)
        coVerify(exactly = 1) { colota.run(userAsked = false, reconnected = any()) }
        manager.stopPeriodicSync()
    }

    // --- A profile switch changes the interval mid-wait ---

    private var ticks = 0

    private fun startPeriodicSyncOnVirtualClock(intervalSeconds: Int, queuedCount: Int = 0): SyncManager {
        val manager = SyncManager(dbHelper, networkManager, networkMonitor, scope, clock = { scope.testScheduler.currentTime })
        manager.switchInterval(intervalSeconds)
        coEvery { networkMonitor.isNetworkAvailable() } returns true
        every { dbHelper.getQueuedCount() } returns queuedCount
        every { dbHelper.getQueuedLocations(50) } returns emptyList()
        every { AppLogger.d("SyncManager", match { it.startsWith("Sync tick:") }) } answers { ticks += 1 }
        manager.startPeriodicSync()
        return manager
    }

    private fun SyncManager.switchInterval(seconds: Int) = updateConfig(
        endpoint = "https://example.com",
        syncIntervalSeconds = seconds,
        retryIntervalSeconds = 30,
        isOfflineMode = false,
        syncCondition = "any",
        syncSsid = "",
        authHeaders = emptyMap()
    )

    @Test
    fun `a shorter interval applies to the wait already running instead of after it`() = scope.runTest {
        val manager = startPeriodicSyncOnVirtualClock(300)

        advanceTimeBy(10_000)
        manager.switchInterval(60)

        advanceTimeBy(49_000)
        assertEquals("60 s from the start of the wait has not passed yet", 0, ticks)
        advanceTimeBy(2_000)
        assertEquals("the profile's 60 s is honoured, not the 300 s the wait began with", 1, ticks)
        advanceTimeBy(60_000)
        assertEquals("the new interval sets the cadence from then on", 2, ticks)
        manager.stopPeriodicSync()
    }

    @Test
    fun `a shorter interval already served by the running wait syncs at once`() = scope.runTest {
        val manager = startPeriodicSyncOnVirtualClock(300)

        advanceTimeBy(200_000)
        manager.switchInterval(60)
        runCurrent()

        assertEquals("200 s have passed, more than the new 60 s, so no further wait is owed", 1, ticks)
        advanceTimeBy(59_000)
        assertEquals(1, ticks)
        advanceTimeBy(2_000)
        assertEquals(2, ticks)
        manager.stopPeriodicSync()
    }

    @Test
    fun `a longer interval extends the wait already running`() = scope.runTest {
        val manager = startPeriodicSyncOnVirtualClock(60)

        advanceTimeBy(30_000)
        manager.switchInterval(300)

        advanceTimeBy(269_000)
        assertEquals("the old 60 s must not fire once more before the new interval takes over", 0, ticks)
        advanceTimeBy(2_000)
        assertEquals(1, ticks)
        manager.stopPeriodicSync()
    }

    @Test
    fun `an interval change during a backoff does not cut the backoff short`() = scope.runTest {
        val manager = startPeriodicSyncOnVirtualClock(10, queuedCount = 5)

        advanceTimeBy(20_000)
        verify(exactly = 1) { dbHelper.getQueuedLocations(50) }
        manager.switchInterval(5)

        advanceTimeBy(19_000)
        verify(exactly = 1) { dbHelper.getQueuedLocations(50) }
        advanceTimeBy(2_000)
        verify(exactly = 2) { dbHelper.getQueuedLocations(50) }
        manager.stopPeriodicSync()
    }

    // --- One corrupt row in a chunk ---

    @Test
    fun `syncQueue isolates exception in single item without cancelling chunk`() = scope.runTest {
        mockkObject(LocationServiceModule.Companion)
        every { LocationServiceModule.sendSyncErrorEvent(any(), any()) } returns true

        syncManager.updateConfig(
            endpoint = "https://example.com",
            syncIntervalSeconds = 0,
            retryIntervalSeconds = 30,
            isOfflineMode = false,
            syncCondition = "any",
            syncSsid = "",
            authHeaders = emptyMap()
        )

        val corrupted = QueuedLocation(1L, 100L, "NOT_VALID_JSON", 0)
        val valid = QueuedLocation(2L, 101L, """{"lat":52.0}""", 0)
        every { dbHelper.getQueuedLocations(50) } returnsMany listOf(
            listOf(corrupted, valid),
            emptyList()
        )
        coEvery { networkManager.sendToEndpoint(any(), any(), any(), any(), any()) } returns BatchResult.Success

        syncManager.manualFlush()

        coVerify(atLeast = 1) { networkManager.sendToEndpoint(any(), any(), any(), any(), any()) }
        verify { dbHelper.incrementRetryCount(1L, "Corrupt payload") }
        verify { dbHelper.markLocationsSent(listOf(101L)) }

        unmockkObject(LocationServiceModule.Companion)
    }

    // --- apiFormat passthrough ---

    @Test
    fun `queueAndSend passes apiFormat to sendToEndpoint`() = scope.runTest {
        syncManager.updateConfig(
            endpoint = "https://example.com",
            syncIntervalSeconds = 0,
            retryIntervalSeconds = 30,
            isOfflineMode = false,
            syncCondition = "any",
            syncSsid = "",
            authHeaders = emptyMap(),
            httpMethod = "POST",
            apiFormat = ApiFormat.TRACCAR_JSON
        )

        coEvery { networkMonitor.isNetworkAvailable() } returns true
        coEvery { networkManager.sendToEndpoint(any(), any(), any(), any(), any()) } returns BatchResult.Success

        syncManager.queueAndSend(1L, JSONObject().put("lat", 52.0))

        coVerify { networkManager.sendToEndpoint(any(), any(), any(), "POST", ApiFormat.TRACCAR_JSON) }
    }

    @Test
    fun `syncQueue passes apiFormat to sendToEndpoint during batch sync`() = scope.runTest {
        syncManager.updateConfig(
            endpoint = "https://example.com",
            syncIntervalSeconds = 0,
            retryIntervalSeconds = 30,
            isOfflineMode = false,
            syncCondition = "any",
            syncSsid = "",
            authHeaders = emptyMap(),
            httpMethod = "POST",
            apiFormat = ApiFormat.TRACCAR_JSON
        )

        val item = QueuedLocation(1L, 100L, """{"lat":52.0}""", 0)
        every { dbHelper.getQueuedLocations(50) } returnsMany listOf(listOf(item), emptyList())
        coEvery { networkManager.sendToEndpoint(any(), any(), any(), any(), any()) } returns BatchResult.Success

        syncManager.manualFlush()

        coVerify { networkManager.sendToEndpoint(any(), any(), any(), "POST", ApiFormat.TRACCAR_JSON) }
    }

    // --- Overland batch path ---

    @Test
    fun `batch path uses overlandBatchSize for the fetch limit`() = scope.runTest {
        syncManager.updateConfig(
            endpoint = "https://dawarich.example/api/v1/overland/batches",
            syncIntervalSeconds = 300,
            retryIntervalSeconds = 30,
            isOfflineMode = false,
            syncCondition = "any",
            syncSsid = "",
            authHeaders = emptyMap(),
            apiFormat = ApiFormat.OVERLAND_BATCH,
            overlandBatchSize = 200
        )

        every { dbHelper.getQueuedLocations(any()) } returns emptyList()

        syncManager.manualFlush()

        verify { dbHelper.getQueuedLocations(200) }
    }

    /** Sync Now gives up after a silence, and a fully rejected batch of 50 takes about 100 requests to bisect. */
    @Test
    fun `a bisect reports each finished piece, so Sync Now hears from a long split`() = scope.runTest {
        mockkObject(LocationServiceModule.Companion)
        every { LocationServiceModule.sendSyncProgressEvent(any(), any(), any(), any(), any()) } returns true
        syncManager.updateConfig(
            endpoint = "https://dawarich.example/api/v1/overland/batches",
            syncIntervalSeconds = 300,
            retryIntervalSeconds = 30,
            isOfflineMode = false,
            syncCondition = "any",
            syncSsid = "",
            authHeaders = emptyMap(),
            apiFormat = ApiFormat.OVERLAND_BATCH,
            overlandBatchSize = 50
        )
        val items = (1L..4L).map { QueuedLocation(it, it + 100, """{"lat":52.0,"lon":13.0,"tst":1700000000}""", 0) }
        every { dbHelper.getQueuedLocations(50) } returnsMany listOf(items, emptyList())
        every { dbHelper.getQueuedCount() } returns 4
        coEvery { networkManager.sendBatchToEndpoint(any(), any(), any(), any()) } answers {
            if (firstArg<List<JSONObject>>().size > 1) BatchResult.ClientError(400) else BatchResult.Success
        }

        try {
            syncManager.manualFlush()

            verifyOrder {
                LocationServiceModule.sendSyncProgressEvent(1, 0, 4)
                LocationServiceModule.sendSyncProgressEvent(2, 0, 4)
                LocationServiceModule.sendSyncProgressEvent(3, 0, 4)
                LocationServiceModule.sendSyncProgressEvent(4, 0, 4)
            }
        } finally {
            unmockkObject(LocationServiceModule.Companion)
        }
    }

    @Test
    fun `an Overland flush sends the whole queue, each point once`() = scope.runTest {
        syncManager.updateConfig(
            endpoint = "https://dawarich.example/api/v1/overland/batches",
            syncIntervalSeconds = 300,
            retryIntervalSeconds = 30,
            isOfflineMode = false,
            syncCondition = "any",
            syncSsid = "",
            authHeaders = emptyMap(),
            apiFormat = ApiFormat.OVERLAND_BATCH,
            overlandBatchSize = 50
        )
        fakeQueue(620)
        val sizes = mutableListOf<Int>()
        coEvery { networkManager.sendBatchToEndpoint(any(), any(), any(), any()) } answers {
            sizes += firstArg<List<JSONObject>>().size
            BatchResult.Success
        }

        syncManager.manualFlush()

        assertEquals(List(12) { 50 } + 20, sizes)
        assertEquals(0, dbHelper.getQueuedCount())
    }

    // --- One sender at a time ---

    @Test
    fun `a manual flush during another waits instead of posting the same rows again`() = scope.runTest {
        syncManager.updateConfig(
            endpoint = "https://example.com",
            syncIntervalSeconds = 0,
            retryIntervalSeconds = 30,
            isOfflineMode = false,
            syncCondition = "any",
            syncSsid = "",
            authHeaders = emptyMap()
        )
        fakeQueue(20)
        coEvery { networkManager.sendToEndpoint(any(), any(), any(), any(), any()) } coAnswers { delay(1_000); BatchResult.Success }

        launch { syncManager.manualFlush() }
        launch { syncManager.manualFlush() }
        advanceUntilIdle()

        // Both passes fetch the oldest rows first, so a second pass beside the first posts every row twice
        coVerify(exactly = 20) { networkManager.sendToEndpoint(any(), any(), any(), any(), any()) }
    }

    @Test
    fun `a periodic tick during a manual flush waits and counts no failure`() = scope.runTest {
        syncManager.updateConfig(
            endpoint = "https://example.com",
            syncIntervalSeconds = 1,
            retryIntervalSeconds = 1,
            isOfflineMode = false,
            syncCondition = "any",
            syncSsid = "",
            authHeaders = emptyMap()
        )
        coEvery { networkMonitor.isNetworkAvailable() } returns true
        fakeQueue(20)
        coEvery { networkManager.sendToEndpoint(any(), any(), any(), any(), any()) } coAnswers { delay(1_500); BatchResult.Success }

        launch { syncManager.manualFlush() }
        syncManager.startPeriodicSync()
        // The ticks at 1 s and 2 s land while the flush still holds its chunks
        advanceTimeBy(3_600)
        syncManager.stopPeriodicSync()

        coVerify(exactly = 20) { networkManager.sendToEndpoint(any(), any(), any(), any(), any()) }
        assertEquals(0, getField("consecutiveFailures"))
    }

    @Test
    fun `an instant send during a pass is posted once, by the pass`() = scope.runTest {
        syncManager.updateConfig(
            endpoint = "https://example.com",
            syncIntervalSeconds = 0,
            retryIntervalSeconds = 30,
            isOfflineMode = false,
            syncCondition = "any",
            syncSsid = "",
            authHeaders = emptyMap()
        )
        coEvery { networkMonitor.isNetworkAvailable() } returns true
        fakeQueue(10)
        coEvery { networkManager.sendToEndpoint(any(), any(), any(), any(), any()) } coAnswers { delay(1_000); BatchResult.Success }

        launch { syncManager.manualFlush() }
        syncManager.queueAndSend(500L, JSONObject().put("lat", 53.0))
        advanceUntilIdle()

        coVerify(exactly = 1) {
            networkManager.sendToEndpoint(match { it.optDouble("lat") == 53.0 }, any(), any(), any(), any())
        }
        verify(exactly = 0) { dbHelper.removeFromQueueByLocationId(500L) }
    }

    @Test
    fun `a manual flush reports progress after a chunk that sent nothing`() = scope.runTest {
        mockkObject(LocationServiceModule.Companion)
        every { LocationServiceModule.sendSyncProgressEvent(any(), any(), any(), any()) } returns true
        syncManager.updateConfig(
            endpoint = "https://example.com",
            syncIntervalSeconds = 0,
            retryIntervalSeconds = 30,
            isOfflineMode = false,
            syncCondition = "any",
            syncSsid = "",
            authHeaders = emptyMap()
        )
        fakeQueue(10)
        coEvery { networkManager.sendToEndpoint(any(), any(), any(), any(), any()) } returns BatchResult.NetworkError

        syncManager.manualFlush()

        // Sync Now frees its button after a silence, so a pass that only fails must still report
        verify { LocationServiceModule.sendSyncProgressEvent(0, 10, 10, null) }

        unmockkObject(LocationServiceModule.Companion)
    }

    @Test
    fun `batch path reports progress after a batch that sent nothing`() = scope.runTest {
        mockkObject(LocationServiceModule.Companion)
        every { LocationServiceModule.sendSyncProgressEvent(any(), any(), any(), any()) } returns true
        syncManager.updateConfig(
            endpoint = "https://dawarich.example/api/v1/overland/batches",
            syncIntervalSeconds = 300,
            retryIntervalSeconds = 30,
            isOfflineMode = false,
            syncCondition = "any",
            syncSsid = "",
            authHeaders = emptyMap(),
            apiFormat = ApiFormat.OVERLAND_BATCH,
            overlandBatchSize = 50
        )
        val items = (1L..50L).map {
            QueuedLocation(it, it + 100, """{"lat":52.0,"lon":13.0,"tst":1700000000}""", 0)
        }
        every { dbHelper.getQueuedLocations(50) } returns items
        every { dbHelper.getQueuedCount() } returns 50
        coEvery { networkManager.sendBatchToEndpoint(any(), any(), any(), any()) } returns BatchResult.NetworkError

        syncManager.manualFlush()

        // Sync Now frees its button after a silence, so a batch that only fails must still report
        verify { LocationServiceModule.sendSyncProgressEvent(0, 50, 50, null) }

        unmockkObject(LocationServiceModule.Companion)
    }

    @Test
    fun `a manual flush waiting on a periodic pass hears that pass report`() = scope.runTest {
        mockkObject(LocationServiceModule.Companion)
        every { LocationServiceModule.sendSyncProgressEvent(any(), any(), any(), any()) } returns true
        syncManager.updateConfig(
            endpoint = "https://example.com",
            syncIntervalSeconds = 1,
            retryIntervalSeconds = 1,
            isOfflineMode = false,
            syncCondition = "any",
            syncSsid = "",
            authHeaders = emptyMap()
        )
        coEvery { networkMonitor.isNetworkAvailable() } returns true
        fakeQueue(20)
        coEvery { networkManager.sendToEndpoint(any(), any(), any(), any(), any()) } coAnswers { delay(1_500); BatchResult.Success }

        syncManager.startPeriodicSync()
        advanceTimeBy(1_200)
        launch { syncManager.manualFlush() }
        advanceTimeBy(1_400)

        // The periodic pass has no screen of its own, but the waiting flush does and would give up on silence
        verify { LocationServiceModule.sendSyncProgressEvent(10, 0, 20, null) }
        // Only the periodic pass has posted so far, so the event can only be its report
        coVerify(exactly = 20) { networkManager.sendToEndpoint(any(), any(), any(), any(), any()) }

        syncManager.stopPeriodicSync()
        unmockkObject(LocationServiceModule.Companion)
    }

    @Test
    fun `a slow instant send does not hold back the next fix`() = scope.runTest {
        syncManager.updateConfig(
            endpoint = "https://example.com",
            syncIntervalSeconds = 0,
            retryIntervalSeconds = 30,
            isOfflineMode = false,
            syncCondition = "any",
            syncSsid = "",
            authHeaders = emptyMap()
        )
        coEvery { networkMonitor.isNetworkAvailable() } returns true
        fakeQueue(0)
        coEvery { networkManager.sendToEndpoint(any(), any(), any(), any(), any()) } coAnswers { delay(5_000); BatchResult.Success }

        launch { syncManager.queueAndSend(1L, JSONObject().put("lat", 1.0)) }
        advanceTimeBy(1_000)
        launch { syncManager.queueAndSend(2L, JSONObject().put("lat", 2.0)) }
        advanceTimeBy(100)

        // Two instant sends never carry the same row, so serialising them would buy nothing
        coVerify(exactly = 1) {
            networkManager.sendToEndpoint(match { it.optDouble("lat") == 2.0 }, any(), any(), any(), any())
        }
    }

    @Test
    fun `a manual flush started during an instant send does not post that row again`() = scope.runTest {
        syncManager.updateConfig(
            endpoint = "https://example.com",
            syncIntervalSeconds = 0,
            retryIntervalSeconds = 30,
            isOfflineMode = false,
            syncCondition = "any",
            syncSsid = "",
            authHeaders = emptyMap()
        )
        coEvery { networkMonitor.isNetworkAvailable() } returns true
        fakeQueue(0)
        coEvery { networkManager.sendToEndpoint(any(), any(), any(), any(), any()) } coAnswers { delay(1_000); BatchResult.Success }

        launch { syncManager.queueAndSend(500L, JSONObject().put("lat", 53.0), bypassInterval = true) }
        launch { syncManager.manualFlush() }
        advanceUntilIdle()

        // Zone entry starts both together, and the flush fetches the heartbeat row the instant send is posting
        coVerify(exactly = 1) {
            networkManager.sendToEndpoint(match { it.optDouble("lat") == 53.0 }, any(), any(), any(), any())
        }
    }

    @Test
    fun `points sent together are all queued before the first send and go out in order`() = scope.runTest {
        configurePerItem()
        coEvery { networkMonitor.isNetworkAvailable() } returns true
        fakeQueue(0)
        coEvery { networkManager.sendToEndpoint(any(), any(), any(), any(), any()) } coAnswers { delay(10_000); BatchResult.Success }

        launch { syncManager.queueAndSendAll(listOf(500L to JSONObject().put("lat", 1.0), 501L to JSONObject().put("lat", 2.0))) }
        advanceTimeBy(100)
        // The first send still waits, and a point outside the queue would never reach the server if the app is killed now
        verify { dbHelper.addToQueue(500L, any()); dbHelper.addToQueue(501L, any()) }
        coVerify(exactly = 1) { networkManager.sendToEndpoint(any(), any(), any(), any(), any()) }

        advanceUntilIdle()
        coVerifyOrder {
            networkManager.sendToEndpoint(match { it.optDouble("lat") == 1.0 }, any(), any(), any(), any())
            networkManager.sendToEndpoint(match { it.optDouble("lat") == 2.0 }, any(), any(), any(), any())
        }
    }

    @Test
    fun `a flush does not post a point that waits for the send before it`() = scope.runTest {
        configurePerItem()
        coEvery { networkMonitor.isNetworkAvailable() } returns true
        fakeQueue(0)
        coEvery { networkManager.sendToEndpoint(any(), any(), any(), any(), any()) } coAnswers { delay(1_000); BatchResult.Success }

        launch { syncManager.queueAndSendAll(listOf(500L to JSONObject().put("lat", 1.0), 501L to JSONObject().put("lat", 2.0))) }
        launch { syncManager.manualFlush() }
        advanceUntilIdle()

        coVerify(exactly = 1) { networkManager.sendToEndpoint(match { it.optDouble("lat") == 1.0 }, any(), any(), any(), any()) }
        coVerify(exactly = 1) { networkManager.sendToEndpoint(match { it.optDouble("lat") == 2.0 }, any(), any(), any(), any()) }
    }

    @Test
    fun `a rate limit on one point leaves it and the ones after it queued`() = scope.runTest {
        configurePerItem()
        fakeQueue(0)
        coEvery { networkMonitor.isNetworkAvailable() } returns true
        coEvery { networkManager.sendToEndpoint(any(), any(), any(), any(), any()) } returns BatchResult.RateLimited(30)

        syncManager.queueAndSendAll(listOf(500L to JSONObject().put("lat", 1.0), 501L to JSONObject().put("lat", 2.0)))

        assertEquals(2, dbHelper.getQueuedCount())
        coVerify(exactly = 1) { networkManager.sendToEndpoint(any(), any(), any(), any(), any()) }
    }

    @Test
    fun `a point that waited is not sent once the wifi is gone`() = scope.runTest {
        syncManager.updateConfig(
            endpoint = "https://example.com",
            syncIntervalSeconds = 0,
            retryIntervalSeconds = 30,
            isOfflineMode = false,
            syncCondition = "wifi_any",
            syncSsid = "",
            authHeaders = emptyMap()
        )
        every { networkMonitor.isNetworkAvailable() } returns true
        var onWifi = true
        every { networkMonitor.isUnmeteredConnection() } answers { onWifi }
        // Leaving home drops the wifi while the first send still waits
        coEvery { networkManager.sendToEndpoint(any(), any(), any(), any(), any()) } coAnswers { onWifi = false; BatchResult.Success }

        syncManager.queueAndSendAll(listOf(500L to JSONObject().put("lat", 1.0), 501L to JSONObject().put("lat", 2.0)))

        coVerify(exactly = 1) { networkManager.sendToEndpoint(any(), any(), any(), any(), any()) }
    }

    @Test
    fun `a flush between two queued points does not post the first one a second time`() = scope.runTest {
        configurePerItem()
        coEvery { networkMonitor.isNetworkAvailable() } returns true
        fakeQueue(0)
        coEvery { networkManager.sendToEndpoint(any(), any(), any(), any(), any()) } returns BatchResult.Success
        every { dbHelper.addToQueue(501L, any()) } answers {
            launch(Dispatchers.Unconfined) { syncManager.manualFlush() }
            99L
        }

        syncManager.queueAndSendAll(
            listOf(500L to JSONObject().put("lat", 1.0).put("lon", 1.0), 501L to JSONObject().put("lat", 2.0).put("lon", 2.0))
        )
        advanceUntilIdle()

        coVerify(exactly = 1) { networkManager.sendToEndpoint(match { it.optDouble("lat") == 1.0 }, any(), any(), any(), any()) }
    }

    @Test
    fun `a manual flush cancelled while it waits still sends its ending event`() = scope.runTest {
        mockkObject(LocationServiceModule.Companion)
        every { LocationServiceModule.sendSyncProgressEvent(any(), any(), any(), any()) } returns true
        syncManager.updateConfig(
            endpoint = "https://example.com",
            syncIntervalSeconds = 0,
            retryIntervalSeconds = 30,
            isOfflineMode = false,
            syncCondition = "any",
            syncSsid = "",
            authHeaders = emptyMap()
        )
        fakeQueue(20)
        coEvery { networkManager.sendToEndpoint(any(), any(), any(), any(), any()) } coAnswers { delay(1_500); BatchResult.Success }

        launch { syncManager.manualFlush() }
        val waiting = launch { syncManager.manualFlush() }
        advanceTimeBy(100)
        waiting.cancel()
        advanceTimeBy(100)

        // Sync Now waits for this event, so a flush stopped before it got the lock must still send one
        verify { LocationServiceModule.sendSyncProgressEvent(0, 0, 0, 20) }

        advanceUntilIdle()
        unmockkObject(LocationServiceModule.Companion)
    }

    @Test
    fun `a tick that finds only a row an instant send is posting counts no failure`() = scope.runTest {
        syncManager.updateConfig(
            endpoint = "https://example.com",
            syncIntervalSeconds = 0,
            retryIntervalSeconds = 1,
            isOfflineMode = false,
            syncCondition = "any",
            syncSsid = "",
            authHeaders = emptyMap()
        )
        coEvery { networkMonitor.isNetworkAvailable() } returns true
        fakeQueue(0)
        coEvery { networkManager.sendToEndpoint(any(), any(), any(), any(), any()) } coAnswers { delay(3_000); BatchResult.Success }

        launch { syncManager.queueAndSend(500L, JSONObject().put("lat", 53.0)) }
        syncManager.startPeriodicSync()
        advanceTimeBy(1_500)
        syncManager.stopPeriodicSync()

        assertEquals(0, getField("consecutiveFailures"))
        coVerify(exactly = 1) { networkManager.sendToEndpoint(any(), any(), any(), any(), any()) }
    }

    // --- What a failed send tells the pass ---

    private fun configurePerItem() {
        syncManager.updateConfig(
            endpoint = "https://example.com",
            syncIntervalSeconds = 0,
            retryIntervalSeconds = 30,
            isOfflineMode = false,
            syncCondition = "any",
            syncSsid = "",
            authHeaders = emptyMap()
        )
    }

    /** A dead host fails every row the same way, so one chunk is enough to know it. */
    @Test
    fun `an unreachable server costs one chunk, not a whole batch`() = scope.runTest {
        configurePerItem()
        fakeQueue(50)
        coEvery { networkManager.sendToEndpoint(any(), any(), any(), any(), any()) } returns BatchResult.NetworkError

        syncManager.manualFlush()

        coVerify(exactly = 10) { networkManager.sendToEndpoint(any(), any(), any(), any(), any()) }
        verify(exactly = 0) { dbHelper.incrementRetryCount(any(), any()) }
    }

    /** A flaky link still delivers, so a chunk that got rows through keeps the pass going. */
    @Test
    fun `a chunk that gets some rows through keeps going`() = scope.runTest {
        configurePerItem()
        fakeQueue(20)
        var calls = 0
        coEvery { networkManager.sendToEndpoint(any(), any(), any(), any(), any()) } coAnswers {
            if (calls++ % 2 == 0) BatchResult.Success else BatchResult.NetworkError
        }

        syncManager.manualFlush()

        coVerify(atLeast = 20) { networkManager.sendToEndpoint(any(), any(), any(), any(), any()) }
        verify(exactly = 0) { dbHelper.incrementRetryCount(any(), any()) }
    }

    @Test
    fun `a chunk with a server error keeps going while rows get through`() = scope.runTest {
        configurePerItem()
        fakeQueue(20)
        var calls = 0
        coEvery { networkManager.sendToEndpoint(any(), any(), any(), any(), any()) } coAnswers {
            if (calls++ % 2 == 0) BatchResult.Success else BatchResult.ServerError(500)
        }

        syncManager.manualFlush()

        coVerify(atLeast = 20) { networkManager.sendToEndpoint(any(), any(), any(), any(), any()) }
    }

    @Test
    fun `a chunk of server errors with nothing sent ends the pass`() = scope.runTest {
        configurePerItem()
        fakeQueue(50)
        coEvery { networkManager.sendToEndpoint(any(), any(), any(), any(), any()) } returns BatchResult.ServerError(500)

        syncManager.manualFlush()

        coVerify(exactly = 10) { networkManager.sendToEndpoint(any(), any(), any(), any(), any()) }
        verify(exactly = 10) { dbHelper.incrementRetryCount(any(), "5xx: 500") }
    }

    /** A 502 to 504 is the proxy saying the app behind it is down, which says nothing about the row. */
    @Test
    fun `a gateway outage keeps the rows in place`() = scope.runTest {
        configurePerItem()
        fakeQueue(50)
        coEvery { networkManager.sendToEndpoint(any(), any(), any(), any(), any()) } returns BatchResult.ServerError(503)

        syncManager.manualFlush()

        coVerify(exactly = 10) { networkManager.sendToEndpoint(any(), any(), any(), any(), any()) }
        verify(exactly = 0) { dbHelper.incrementRetryCount(any(), any()) }
    }

    /** A row kept in place stays at the head of the queue, so each later fetch in the pass would post it again. */
    @Test
    fun `a row that failed in transport is not posted again in the same pass`() = scope.runTest {
        configurePerItem()
        fakeQueue(15)
        var calls = 0
        coEvery { networkManager.sendToEndpoint(any(), any(), any(), any(), any()) } coAnswers {
            if (++calls == 1) BatchResult.NetworkError else BatchResult.Success
        }

        syncManager.manualFlush()

        coVerify(exactly = 15) { networkManager.sendToEndpoint(any(), any(), any(), any(), any()) }
    }

    /** One rejected row must not stall the good rows behind it. */
    @Test
    fun `rejected rows do not stop the rows behind them`() = scope.runTest {
        configurePerItem()
        fakeQueue(20)
        coEvery { networkManager.sendToEndpoint(any(), any(), any(), any(), any()) } returns BatchResult.ClientError(400)

        syncManager.manualFlush()

        coVerify(exactly = 20) { networkManager.sendToEndpoint(any(), any(), any(), any(), any()) }
        verify(exactly = 20) { dbHelper.incrementRetryCount(any(), "4xx: 400") }
    }

    /** A 429 asks the client to slow down, so nothing more goes out in this pass. */
    @Test
    fun `a rate limit ends the pass after the chunk that hit it`() = scope.runTest {
        configurePerItem()
        fakeQueue(50)
        var calls = 0
        coEvery { networkManager.sendToEndpoint(any(), any(), any(), any(), any()) } coAnswers {
            if (++calls == 3) BatchResult.RateLimited(30) else BatchResult.Success
        }

        syncManager.manualFlush()

        coVerify(exactly = 10) { networkManager.sendToEndpoint(any(), any(), any(), any(), any()) }
        verify { dbHelper.markLocationsSent(match { it.size == 9 }) }
        verify(exactly = 0) { dbHelper.incrementRetryCount(any(), any()) }
    }

    /** An outage is the server's fault, so the row keeps its place and points reach the server in order. */
    @Test
    fun `an instant send that cannot connect keeps its place in the queue`() = scope.runTest {
        configurePerItem()
        every { dbHelper.addToQueue(any(), any()) } returns 42L
        coEvery { networkMonitor.isNetworkAvailable() } returns true
        coEvery { networkManager.sendToEndpoint(any(), any(), any(), any(), any()) } returns BatchResult.NetworkError

        syncManager.queueAndSend(1L, JSONObject().put("lat", 52.0))

        coVerify(exactly = 1) { networkManager.sendToEndpoint(any(), any(), any(), any(), any()) }
        verify(exactly = 0) { dbHelper.incrementRetryCount(any(), any()) }
        verify(exactly = 0) { dbHelper.removeFromQueueByLocationId(any()) }
    }

    // --- The wait a 429 asks for ---

    private var now = 0L

    private fun rateLimitedManager(apiFormat: ApiFormat = ApiFormat.FIELD_MAPPED): SyncManager {
        val manager = SyncManager(dbHelper, networkManager, networkMonitor, scope, clock = { now })
        manager.updateConfig(
            endpoint = "https://example.com",
            syncIntervalSeconds = 0,
            retryIntervalSeconds = 30,
            isOfflineMode = false,
            syncCondition = "any",
            syncSsid = "",
            authHeaders = emptyMap(),
            apiFormat = apiFormat
        )
        coEvery { networkMonitor.isNetworkAvailable() } returns true
        return manager
    }

    @Test
    fun `a flush inside the Retry-After wait sends nothing, and the next one after it does`() = scope.runTest {
        val manager = rateLimitedManager()
        fakeQueue(5)
        coEvery { networkManager.sendToEndpoint(any(), any(), any(), any(), any()) } returns BatchResult.RateLimited(30)
        manager.manualFlush()
        clearMocks(networkManager, answers = false)

        now += 29_000
        manager.manualFlush()
        coVerify(exactly = 0) { networkManager.sendToEndpoint(any(), any(), any(), any(), any()) }

        now += 2_000
        coEvery { networkManager.sendToEndpoint(any(), any(), any(), any(), any()) } returns BatchResult.Success
        manager.manualFlush()
        coVerify(exactly = 5) { networkManager.sendToEndpoint(any(), any(), any(), any(), any()) }
    }

    @Test
    fun `a 429 without Retry-After waits 60 s`() = scope.runTest {
        val manager = rateLimitedManager()
        fakeQueue(1)
        coEvery { networkManager.sendToEndpoint(any(), any(), any(), any(), any()) } returns BatchResult.RateLimited(null)

        manager.manualFlush()

        assertEquals(60L, manager.rateLimitWaitSeconds())
    }

    @Test
    fun `a flush that ends rate limited tells the screen how long to wait`() = scope.runTest {
        mockkObject(LocationServiceModule)
        every { LocationServiceModule.sendSyncProgressEvent(any(), any(), any(), any(), any()) } returns true
        val manager = rateLimitedManager()
        fakeQueue(1)
        coEvery { networkManager.sendToEndpoint(any(), any(), any(), any(), any()) } returns BatchResult.RateLimited(45)

        try {
            manager.manualFlush()

            verify { LocationServiceModule.sendSyncProgressEvent(0, 1, 1, 1, 45L) }
        } finally {
            unmockkObject(LocationServiceModule)
        }
    }

    @Test
    fun `a flush skipped inside the wait still ends the screen's pass and says how long is left`() = scope.runTest {
        mockkObject(LocationServiceModule)
        every { LocationServiceModule.sendSyncProgressEvent(any(), any(), any(), any(), any()) } returns true
        val manager = rateLimitedManager()
        fakeQueue(3)
        coEvery { networkManager.sendToEndpoint(any(), any(), any(), any(), any()) } returns BatchResult.RateLimited(60)
        try {
            manager.manualFlush()
            now += 15_000
            manager.manualFlush()

            verify { LocationServiceModule.sendSyncProgressEvent(0, 0, 0, 3, 45L) }
        } finally {
            unmockkObject(LocationServiceModule)
        }
    }

    /** With tracking off every Sync now runs on a service that stops after it. */
    @Test
    fun `the wait outlives the SyncManager that met the 429`() = scope.runTest {
        fakeQueue(3)
        coEvery { networkManager.sendToEndpoint(any(), any(), any(), any(), any()) } returns BatchResult.RateLimited(300)
        rateLimitedManager().manualFlush()
        clearMocks(networkManager, answers = false)

        rateLimitedManager().manualFlush()

        coVerify(exactly = 0) { networkManager.sendToEndpoint(any(), any(), any(), any(), any()) }
    }

    @Test
    fun `the longest Retry-After in a chunk sets the wait`() = scope.runTest {
        val manager = rateLimitedManager()
        fakeQueue(10)
        var calls = 0
        coEvery { networkManager.sendToEndpoint(any(), any(), any(), any(), any()) } coAnswers {
            when (++calls) {
                1 -> BatchResult.RateLimited(null)
                4 -> BatchResult.RateLimited(600)
                else -> BatchResult.Success
            }
        }

        manager.manualFlush()

        assertEquals(600L, manager.rateLimitWaitSeconds())
    }

    @Test
    fun `an instant send inside the wait stays queued without a request`() = scope.runTest {
        val manager = rateLimitedManager()
        fakeQueue(1)
        coEvery { networkManager.sendToEndpoint(any(), any(), any(), any(), any()) } returns BatchResult.RateLimited(30)
        manager.queueAndSend(1L, JSONObject().put("lat", 52.0))
        clearMocks(networkManager, answers = false)

        manager.queueAndSend(2L, JSONObject().put("lat", 52.1))

        coVerify(exactly = 0) { networkManager.sendToEndpoint(any(), any(), any(), any(), any()) }
        verify(exactly = 0) { dbHelper.removeFromQueueByLocationId(any()) }
    }

    @Test
    fun `a batch 429 starts the wait too`() = scope.runTest {
        val manager = rateLimitedManager(ApiFormat.OVERLAND_BATCH)
        val items = (1L..3L).map { QueuedLocation(it, it + 100, """{"lat":52.0,"lon":13.0,"tst":1700000000}""", 0) }
        every { dbHelper.getQueuedLocations(50) } returns items
        coEvery { networkManager.sendBatchToEndpoint(any(), any(), any(), any()) } returns BatchResult.RateLimited(120)

        manager.manualFlush()
        manager.manualFlush()

        coVerify(exactly = 1) { networkManager.sendBatchToEndpoint(any(), any(), any(), any()) }
        assertEquals(120L, manager.rateLimitWaitSeconds())
    }

    @Test
    fun `a periodic tick inside the wait sends nothing`() = scope.runTest {
        val manager = startPeriodicSyncOnVirtualClock(60, queuedCount = 5)
        fakeQueue(5)
        coEvery { networkManager.sendToEndpoint(any(), any(), any(), any(), any()) } returns BatchResult.RateLimited(300)
        manager.manualFlush()
        clearMocks(networkManager, answers = false)

        advanceTimeBy(61_000)

        assertEquals("the tick itself still runs and logs", 1, ticks)
        coVerify(exactly = 0) { networkManager.sendToEndpoint(any(), any(), any(), any(), any()) }
        manager.stopPeriodicSync()
    }

    /**
     * Rows leave only when a pass or an instant send removes them, so two senders running together see the same rows.
     * The first [refusedBefore] rows carry a refusal, and the least refused rows come first, as in the database.
     */
    private fun fakeQueue(size: Int, refusedBefore: Int = 0) {
        val queue = (1L..size.toLong()).map { QueuedLocation(it, it + 100, """{"lat":52.0,"lon":13.0,"tst":1700000000}""", if (it <= refusedBefore) 1 else 0) }.toMutableList()
        var nextId = size.toLong()
        every { dbHelper.getQueuedLocations(any()) } answers { queue.sortedBy { it.retryCount }.take(firstArg()) }
        every { dbHelper.incrementRetryCount(any(), any()) } answers {
            queue.replaceAll { if (it.queueId == firstArg<Long>()) it.copy(retryCount = it.retryCount + 1) else it }
        }
        every { dbHelper.getQueuedCount() } answers { queue.size }
        every { dbHelper.addToQueue(any(), any()) } answers {
            nextId++
            queue.add(QueuedLocation(nextId, firstArg(), secondArg(), 0))
            nextId
        }
        every { dbHelper.removeBatchFromQueue(any()) } answers {
            val ids = firstArg<List<Long>>()
            queue.removeAll { it.queueId in ids }
        }
        every { dbHelper.removeFromQueueByLocationId(any()) } answers {
            val locationId = firstArg<Long>()
            val before = queue.size
            queue.removeAll { it.locationId == locationId }
            before - queue.size
        }
    }

    private fun setField(name: String, value: Any?) {
        val field = SyncManager::class.java.getDeclaredField(name)
        field.isAccessible = true
        field.set(syncManager, value)
    }

    private fun getField(name: String): Any? {
        val field = SyncManager::class.java.getDeclaredField(name)
        field.isAccessible = true
        return field.get(syncManager)
    }

    // --- geofence enter and leave events ---

    private fun configureForEvents(
        apiFormat: ApiFormat = ApiFormat.FIELD_MAPPED,
        syncIntervalSeconds: Int = 900,
        isOfflineMode: Boolean = false,
        sendsTransitions: Boolean = true,
    ) {
        every { networkMonitor.isNetworkAvailable() } returns true
        syncManager.updateConfig(
            endpoint = "https://example.com",
            syncIntervalSeconds = syncIntervalSeconds,
            retryIntervalSeconds = 30,
            isOfflineMode = isOfflineMode,
            syncCondition = "any",
            syncSsid = "",
            authHeaders = emptyMap(),
            apiFormat = apiFormat,
            sendsTransitions = sendsTransitions,
        )
    }

    private val leaveHome = JSONObject().put("_type", "transition").put("event", "leave").put("desc", "Home").put("lat", 52.0).put("tst", 1704067200L)
    private val enterWork = JSONObject(leaveHome.toString()).put("event", "enter").put("desc", "Work")

    private fun isEvent(json: JSONObject) = json.optString("_type") == "transition"

    /** Backs the events table with a list and returns the geofence names of the events the server took, in order. */
    private fun postedEvents(): List<String> {
        val table = mutableListOf<QueuedTransition>()
        val posted = mutableListOf<String>()
        every { dbHelper.getQueuedLocations(any()) } returns emptyList()
        every { dbHelper.addTransition(any()) } answers { (table.size + 1L).also { table.add(QueuedTransition(it, firstArg())) } }
        every { dbHelper.getQueuedTransitions(any()) } answers { table.toList() }
        every { dbHelper.removeTransitions(any()) } answers { table.removeAll { it.id in firstArg<List<Long>>() } }
        coEvery { networkManager.sendToEndpoint(match { isEvent(it) }, any(), any(), any(), any()) } answers {
            posted.add(firstArg<JSONObject>().getString("desc"))
            BatchResult.Success
        }
        return posted
    }

    private fun pointRow(id: Long) = QueuedLocation(id, id + 10, JSONObject().put("lat", 52.0).put("tst", 1704067200L).toString(), 0)

    @Test
    fun `an event is stored and sent at once, even on a 15 minute sync interval`() = scope.runTest {
        configureForEvents(syncIntervalSeconds = 900)
        every { dbHelper.addTransition(any()) } returns 7L
        every { dbHelper.getQueuedTransitions(any()) } returns listOf(QueuedTransition(7L, leaveHome.toString()))
        coEvery { networkManager.sendToEndpoint(match { isEvent(it) }, any(), any(), any(), any()) } returns BatchResult.Success

        syncManager.queueTransitions(listOf(leaveHome)) {}

        verify { dbHelper.addTransition(leaveHome.toString()) }
        verify { dbHelper.removeTransitions(listOf(7L)) }
    }

    @Test
    fun `offline mode keeps no events, as it keeps no queued points, but still saves the points`() = scope.runTest {
        configureForEvents(isOfflineMode = true)
        var pointsSaved = false

        syncManager.queueTransitions(listOf(leaveHome)) { pointsSaved = true }

        assertTrue(pointsSaved)
        verify(exactly = 0) { dbHelper.addTransition(any()) }
    }

    /** An app killed during the send never gets to anything after it. */
    @Test
    fun `an event is stored before its points are sent, and a pass in the meantime leaves it alone`() = scope.runTest {
        configureForEvents()
        val posted = postedEvents()

        syncManager.queueTransitions(listOf(leaveHome)) {
            verify { dbHelper.addTransition(leaveHome.toString()) }
            syncManager.manualFlush()
            assertEquals(emptyList<String>(), posted)
        }

        assertEquals(listOf("Home"), posted)
    }

    @Test
    fun `an enter whose points are through waits for the leave before it`() = scope.runTest {
        configureForEvents()
        val posted = postedEvents()

        syncManager.queueTransitions(listOf(leaveHome)) {
            syncManager.queueTransitions(listOf(enterWork)) {}
            assertEquals(emptyList<String>(), posted)
        }

        assertEquals(listOf("Home", "Work"), posted)
    }

    @Test
    fun `an event whose points could not be saved goes out with the next pass`() = scope.runTest {
        configureForEvents()
        val posted = postedEvents()

        runCatching { syncManager.queueTransitions(listOf(leaveHome)) { throw IllegalStateException("restoring") } }
        assertEquals(emptyList<String>(), posted)
        syncManager.manualFlush()

        assertEquals(listOf("Home"), posted)
    }

    @Test
    fun `a pass sends the events after its points, so a server keeping one record per time keeps the point`() = scope.runTest {
        configureForEvents()
        every { dbHelper.getQueuedLocations(any()) } returnsMany listOf(listOf(pointRow(1L)), emptyList())
        every { dbHelper.getQueuedTransitions(any()) } returns listOf(QueuedTransition(7L, leaveHome.toString()))
        coEvery { networkManager.sendToEndpoint(any(), any(), any(), any(), any()) } returns BatchResult.Success

        syncManager.manualFlush()

        coVerifyOrder {
            networkManager.sendToEndpoint(match { !isEvent(it) }, any(), any(), any(), any())
            networkManager.sendToEndpoint(match { isEvent(it) }, any(), any(), any(), any())
        }
        verify { dbHelper.removeTransitions(listOf(7L)) }
    }

    @Test
    fun `a pass capped by the batch limit holds the events back, so they cannot overtake the points still queued`() = scope.runTest {
        configureForEvents()
        every { dbHelper.getQueuedLocations(any()) } answers { listOf(pointRow(System.nanoTime())) }
        every { dbHelper.getQueuedTransitions(any()) } returns listOf(QueuedTransition(7L, leaveHome.toString()))
        coEvery { networkManager.sendToEndpoint(any(), any(), any(), any(), any()) } returns BatchResult.Success

        syncManager.manualFlush()

        coVerify(exactly = 0) { networkManager.sendToEndpoint(match { isEvent(it) }, any(), any(), any(), any()) }
    }

    @Test
    fun `a refused batch holds the events back while untried points wait behind it`() = scope.runTest {
        configureForEvents()
        fakeQueue(100)
        every { dbHelper.getQueuedTransitions(any()) } returns listOf(QueuedTransition(7L, leaveHome.toString()))
        coEvery { networkManager.sendToEndpoint(match { !isEvent(it) }, any(), any(), any(), any()) } returns BatchResult.ClientError(422)

        syncManager.manualFlush()

        coVerify(exactly = 50) { networkManager.sendToEndpoint(any(), any(), any(), any(), any()) }
        coVerify(exactly = 0) { networkManager.sendToEndpoint(match { isEvent(it) }, any(), any(), any(), any()) }
    }

    @Test
    fun `a pass that found the server unreachable keeps the events for the next one`() = scope.runTest {
        configureForEvents()
        every { dbHelper.getQueuedLocations(any()) } returnsMany listOf(listOf(pointRow(1L)), emptyList())
        every { dbHelper.getQueuedTransitions(any()) } returns listOf(QueuedTransition(7L, leaveHome.toString()))
        coEvery { networkManager.sendToEndpoint(any(), any(), any(), any(), any()) } returns BatchResult.NetworkError

        syncManager.manualFlush()

        coVerify(exactly = 0) { networkManager.sendToEndpoint(match { isEvent(it) }, any(), any(), any(), any()) }
        verify(exactly = 0) { dbHelper.removeTransitions(any()) }
    }

    @Test
    fun `a refused event waits in place while the next one still goes out`() = scope.runTest {
        configureForEvents()
        every { dbHelper.getQueuedLocations(any()) } returns emptyList()
        every { dbHelper.getQueuedTransitions(any()) } returns listOf(QueuedTransition(7L, leaveHome.toString()), QueuedTransition(8L, enterWork.toString()))
        coEvery { networkManager.sendToEndpoint(match { it.optString("desc") == "Home" }, any(), any(), any(), any()) } returns BatchResult.ClientError(422)
        coEvery { networkManager.sendToEndpoint(match { it.optString("desc") == "Work" }, any(), any(), any(), any()) } returns BatchResult.Success

        syncManager.manualFlush()

        verify { dbHelper.removeTransitions(listOf(8L)) }
        verify(exactly = 0) { dbHelper.removeTransitions(listOf(7L)) }
    }

    @Test
    fun `a server error stops the events in order, so a later leave cannot go out before an earlier enter`() = scope.runTest {
        configureForEvents()
        every { dbHelper.getQueuedLocations(any()) } returns emptyList()
        every { dbHelper.getQueuedTransitions(any()) } returns listOf(QueuedTransition(7L, enterWork.toString()), QueuedTransition(8L, leaveHome.toString()))
        coEvery { networkManager.sendToEndpoint(any(), any(), any(), any(), any()) } returns BatchResult.ServerError(500)

        syncManager.manualFlush()

        coVerify(exactly = 1) { networkManager.sendToEndpoint(any(), any(), any(), any(), any()) }
    }

    @Test
    fun `a rate limit on an event holds every upload, like one on a point`() = scope.runTest {
        configureForEvents()
        every { dbHelper.getQueuedLocations(any()) } returns emptyList()
        every { dbHelper.getQueuedTransitions(any()) } returns listOf(QueuedTransition(7L, leaveHome.toString()), QueuedTransition(8L, enterWork.toString()))
        coEvery { networkManager.sendToEndpoint(any(), any(), any(), any(), any()) } returns BatchResult.RateLimited(120)

        syncManager.manualFlush()

        assertTrue(syncManager.rateLimitWaitSeconds() > 0)
        coVerify(exactly = 1) { networkManager.sendToEndpoint(any(), any(), any(), any(), any()) }
    }

    @Test
    fun `turning the switch off drops the waiting events, which would otherwise fail every pass`() = scope.runTest {
        configureForEvents(sendsTransitions = false)
        every { dbHelper.getQueuedLocations(any()) } returns emptyList()
        every { dbHelper.getQueuedTransitions(any()) } returns listOf(QueuedTransition(7L, leaveHome.toString()))

        syncManager.manualFlush()

        coVerify(exactly = 0) { networkManager.sendToEndpoint(any(), any(), any(), any(), any()) }
        verify { dbHelper.clearTransitions() }
    }

    @Test
    fun `waiting events alone start a periodic pass`() = scope.runTest {
        configureForEvents(syncIntervalSeconds = 1)
        every { dbHelper.getQueuedCount() } returns 0
        every { dbHelper.getQueuedTransitionCount() } returns 1
        every { dbHelper.getQueuedLocations(any()) } returns emptyList()
        every { dbHelper.getQueuedTransitions(any()) } returns listOf(QueuedTransition(7L, leaveHome.toString()))
        coEvery { networkManager.sendToEndpoint(any(), any(), any(), any(), any()) } returns BatchResult.Success

        syncManager.startPeriodicSync()
        advanceTimeBy(1_500)
        syncManager.stopPeriodicSync()

        verify { dbHelper.removeTransitions(listOf(7L)) }
    }

    @Test
    fun `Overland events go in a request of their own after the points, in the order they happened`() = scope.runTest {
        configureForEvents(apiFormat = ApiFormat.OVERLAND_BATCH)
        every { dbHelper.getQueuedLocations(any()) } returnsMany listOf(listOf(pointRow(1L)), emptyList())
        every { dbHelper.getQueuedTransitions(any()) } returns listOf(QueuedTransition(7L, leaveHome.toString()), QueuedTransition(8L, enterWork.toString()))
        coEvery { networkManager.sendBatchToEndpoint(any(), any(), any(), any(), any()) } returns BatchResult.Success

        syncManager.manualFlush()

        coVerifyOrder {
            networkManager.sendBatchToEndpoint(match { it.size == 1 }, any(), any(), any(), emptyList())
            networkManager.sendBatchToEndpoint(emptyList(), any(), any(), any(), match { events -> events.map { it.getString("desc") } == listOf("Home", "Work") })
        }
        verify { dbHelper.removeTransitions(listOf(7L, 8L)) }
    }

    @Test
    fun `a failed Overland event request keeps the events for the next pass`() = scope.runTest {
        configureForEvents(apiFormat = ApiFormat.OVERLAND_BATCH)
        every { dbHelper.getQueuedLocations(any()) } returns emptyList()
        every { dbHelper.getQueuedTransitions(any()) } returns listOf(QueuedTransition(7L, leaveHome.toString()))
        coEvery { networkManager.sendBatchToEndpoint(any(), any(), any(), any(), any()) } returns BatchResult.ServerError(500)

        syncManager.manualFlush()

        verify(exactly = 0) { dbHelper.removeTransitions(any()) }
    }

    /** Answers the first post of an event with [first] and takes every later one. */
    private fun eventAnswered(first: BatchResult): () -> Int {
        val waiting = mutableListOf(QueuedTransition(7L, leaveHome.toString()))
        every { dbHelper.getQueuedTransitions(any()) } answers { waiting.toList() }
        every { dbHelper.getQueuedTransitionCount() } answers { waiting.size }
        every { dbHelper.removeTransitions(any()) } answers { waiting.clear() }
        var posts = 0
        fun answer() = if (++posts == 1) first else BatchResult.Success
        coEvery { networkManager.sendToEndpoint(match { isEvent(it) }, any(), any(), any(), any()) } answers { answer() }
        coEvery { networkManager.sendBatchToEndpoint(any(), any(), any(), any(), match { it.isNotEmpty() }) } answers { answer() }
        return { posts }
    }

    @Test
    fun `an event that fails after its points is retried 30 s later, not an interval later`() = scope.runTest {
        for (format in listOf(ApiFormat.FIELD_MAPPED, ApiFormat.OVERLAND_BATCH)) {
            configureForEvents(apiFormat = format)
            fakeQueue(5)
            postsSucceed { }
            coEvery { networkManager.sendBatchToEndpoint(any(), any(), any(), any(), any()) } returns BatchResult.Success
            val posts = eventAnswered(BatchResult.ServerError(503))
            syncManager.startPeriodicSync()
            advanceTimeBy(1_000)

            syncManager.queueTransitions(listOf(leaveHome)) {}
            assertEquals("$format", 1, posts())
            assertEquals("$format", 0, dbHelper.getQueuedCount())
            advanceTimeBy(31_000)

            assertEquals("$format", 2, posts())
            syncManager.stopPeriodicSync()
        }
    }

    /** Asking again soon would not change the server's mind. */
    @Test
    fun `an event the server refuses waits for the interval`() = scope.runTest {
        for (format in listOf(ApiFormat.FIELD_MAPPED, ApiFormat.OVERLAND_BATCH)) {
            configureForEvents(apiFormat = format)
            every { dbHelper.getQueuedLocations(any()) } returns emptyList()
            val posts = eventAnswered(BatchResult.ClientError(422))
            syncManager.startPeriodicSync()
            advanceTimeBy(1_000)

            syncManager.queueTransitions(listOf(leaveHome)) {}
            advanceTimeBy(800_000)

            assertEquals("$format", 1, posts())
            syncManager.stopPeriodicSync()
        }
    }
}
