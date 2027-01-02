package com.Colota.bridge

import android.app.Activity
import android.app.Application
import android.content.Context
import android.os.Build
import androidx.test.core.app.ApplicationProvider
import com.Colota.colotaserver.Answer
import com.Colota.colotaserver.ColotaApi
import com.Colota.colotaserver.places.AccountPlaces
import com.Colota.colotaserver.places.PulledPlaces
import com.Colota.colotaserver.places.SyncedPlaces
import com.Colota.colotaserver.places.UnreadablePlaces
import com.Colota.colotaserver.browser.BrowserReading
import com.Colota.colotaserver.pairing.ColotaPairing
import com.Colota.colotaserver.takeover.ColotaRestore
import com.Colota.colotaserver.sync.ColotaStatus
import com.Colota.colotaserver.sync.ColotaSync
import com.Colota.colotaserver.pairing.ColotaUnpairing
import com.Colota.colotaserver.live.LiveSharing
import com.Colota.colotaserver.browser.PhoneUnlock
import com.Colota.colotaserver.keys.RecoveryWords
import com.Colota.colotaserver.live.SharedLink
import com.Colota.colotaserver.takeover.WrongSeed
import com.Colota.data.DatabaseHelper
import com.Colota.service.LocationForegroundService
import com.Colota.util.SecureStorageHelper
import com.Colota.util.SecureStorageHelper.Companion.KEY_COLOTA_DEVICE_TOKEN
import com.Colota.util.SecureStorageHelper.Companion.KEY_COLOTA_MAP_LAYER
import com.Colota.util.SecureStorageHelper.Companion.KEY_COLOTA_MAP_LAYERS
import com.Colota.util.SecureStorageHelper.Companion.KEY_COLOTA_SERVER_URL
import android.security.keystore.UserNotAuthenticatedException
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.BridgeReactContext
import com.facebook.react.bridge.JavaOnlyArray
import com.facebook.react.bridge.JavaOnlyMap
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.WritableArray
import com.facebook.react.bridge.WritableMap
import io.mockk.coEvery
import io.mockk.coVerify
import io.mockk.every
import io.mockk.mockk
import io.mockk.mockkStatic
import io.mockk.slot
import io.mockk.unmockkStatic
import io.mockk.verify
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
class ColotaServerModuleTest {

    private val stored = mutableMapOf<String, String>()
    private val storage = mockk<SecureStorageHelper> {
        every { getString(any(), any()) } answers { stored[firstArg()] ?: secondArg() }
        every { commitStrings(any()) } answers { stored.putAll(firstArg()) }
        every { commitRemove(any()) } answers { stored.keys.removeAll(firstArg<Collection<String>>().toSet()) }
    }
    private val pairing = mockk<ColotaPairing>()
    private val restorer = mockk<ColotaRestore>()
    private val unpairing = mockk<ColotaUnpairing>()
    private val sync = mockk<ColotaSync>()
    private val browserReading = mockk<BrowserReading>()
    private val phoneUnlock = mockk<PhoneUnlock>()
    private val live = mockk<LiveSharing>(relaxed = true)
    private val unlock = mockk<DeviceUnlock>(relaxed = true)
    private val places = mockk<AccountPlaces>(relaxed = true)
    private val placesApi = mockk<ColotaApi>()
    private val gate = mockk<SyncGate>(relaxed = true)
    private val name = ColotaServerModule.deviceName(Build.MODEL)
    private val context = BridgeReactContext(ApplicationProvider.getApplicationContext<Context>())
    private val module = ColotaServerModule(
        context,
        storage,
        { pairing },
        { restorer },
        { unpairing },
        { sync },
        { browserReading },
        { phoneUnlock },
        { live },
        { places },
        unlock,
        CoroutineScope(Dispatchers.Unconfined),
        { _, _ -> placesApi },
        gate
    )

    @Before
    fun setUp() {
        mockkStatic(Arguments::class)
        every { Arguments.createArray() } answers { JavaOnlyArray() }
        every { Arguments.createMap() } answers { JavaOnlyMap() }
        every { unlock.hasScreenLock() } returns true
        coEvery { unlock.unlock("Confirm") } returns true
    }

    @After
    fun tearDown() = unmockkStatic(Arguments::class)

    @Test
    fun `the server counts as paired only with a device token, so a half-saved pairing offers pairing again`() {
        stored[KEY_COLOTA_SERVER_URL] = "https://colota.example"
        val unpaired = mockk<Promise>(relaxed = true)
        module.getServer(unpaired)
        verify { unpaired.resolve(null) }

        stored[KEY_COLOTA_DEVICE_TOKEN] = "token"
        val paired = mockk<Promise>(relaxed = true)
        module.getServer(paired)
        verify { paired.resolve("https://colota.example") }
    }

    @Test
    fun `sync now asks the service for Colota Server only, never for the queue of the own endpoint`() {
        val promise = mockk<Promise>(relaxed = true)
        module.syncNow(promise)

        verify { promise.resolve(null) }
        val app = shadowOf(ApplicationProvider.getApplicationContext<Application>())
        assertEquals(LocationForegroundService.ACTION_SYNC_COLOTA, app.nextStartedService.action)
        assertNull(app.nextStartedService)
    }

    /** The restore refuses the sync's writes, so the screen must not say that the sync started. */
    @Test
    fun `sync now during a restore starts no service`() {
        val promise = mockk<Promise>(relaxed = true)
        DatabaseHelper.setRestoreInProgress(true)
        try {
            module.syncNow(promise)
        } finally {
            DatabaseHelper.setRestoreInProgress(false)
        }

        verify { promise.reject("E_SYNC", any<String>(), any<Throwable>()) }
        assertNull(shadowOf(ApplicationProvider.getApplicationContext<Application>()).nextStartedService)
    }

    @Test
    fun `each pairing outcome reaches the screen as its own code, so it can say what to do next`() {
        val outcomes = listOf(
            Answer.Refused(404) to ("E_REFUSED" to "404"),
            Answer.RateLimited(60) to ("E_RATE_LIMITED" to "60"),
            Answer.RateLimited(null) to ("E_RATE_LIMITED" to "Too many attempts"),
            Answer.Retry(0) to ("E_RETRY" to "0"),
            Answer.Retry(0, untrusted = true) to ("E_UNTRUSTED" to "0")
        )
        for ((answer, rejected) in outcomes) {
            coEvery { pairing.pair("https://colota.example", "code", name) } returns answer
            val promise = mockk<Promise>(relaxed = true)
            module.pair("https://colota.example", "code", promise)
            verify { promise.reject(rejected.first, rejected.second) }
        }

        coEvery { pairing.pair("http://8.8.8.8", "code", name) } throws IllegalArgumentException("unsafe")
        val unsafe = mockk<Promise>(relaxed = true)
        module.pair("http://8.8.8.8", "code", unsafe)
        verify { unsafe.reject("E_PAIR", "unsafe", any<Throwable>()) }

        coEvery { pairing.pair("https://colota.example", "code", name) } returns Answer.Ok(Unit)
        val ok = mockk<Promise>(relaxed = true)
        module.pair("https://colota.example", "code", ok)
        verify { ok.resolve(null) }
    }

    @Test
    fun `the places sync asks the server nothing while the settings keep sync off or the phone isn't paired`() {
        coEvery { gate.allows() } returns true
        val unpaired = mockk<Promise>(relaxed = true)
        module.pullPlaces(unpaired)
        verify { unpaired.resolve(null) }
        coVerify(exactly = 0) { gate.allows() }

        stored[KEY_COLOTA_SERVER_URL] = "https://colota.example"
        stored[KEY_COLOTA_DEVICE_TOKEN] = "token"
        coEvery { gate.allows() } returns false
        val off = mockk<Promise>(relaxed = true)
        module.pullPlaces(off)
        verify { off.resolve(null) }
        coVerify(exactly = 0) { places.pull(any()) }
    }

    @Test
    fun `the server's places reach JS beside the synced list, and a list that doesn't open is refused`() {
        stored[KEY_COLOTA_SERVER_URL] = "https://colota.example"
        stored[KEY_COLOTA_DEVICE_TOKEN] = "token"
        coEvery { gate.allows() } returns true
        val server = PulledPlaces(5, "server", SyncedPlaces(4, "synced", false))
        coEvery { places.pull(placesApi) } returns Answer.Ok(server)
        val promise = mockk<Promise>(relaxed = true)
        module.pullPlaces(promise)
        val pulled = slot<WritableMap>()
        verify { promise.resolve(capture(pulled)) }
        assertEquals(5.0 to "server", pulled.captured.getDouble("version") to pulled.captured.getString("list"))
        assertEquals(4.0 to "synced", pulled.captured.getDouble("syncedVersion") to pulled.captured.getString("synced"))

        coEvery { places.pull(placesApi) } returns null
        val notRecording = mockk<Promise>(relaxed = true)
        module.pullPlaces(notRecording)
        verify { notRecording.resolve(null) }

        coEvery { places.pull(placesApi) } throws UnreadablePlaces()
        val unreadable = mockk<Promise>(relaxed = true)
        module.pullPlaces(unreadable)
        verify { unreadable.reject("E_PLACES", any<String>(), any<Throwable>()) }

        coEvery { places.pull(placesApi) } returns Answer.RateLimited(30)
        val limited = mockk<Promise>(relaxed = true)
        module.pullPlaces(limited)
        verify { limited.reject("E_RATE_LIMITED", "30") }
    }

    @Test
    fun `the map layers come from the phone alone while the settings keep sync off, and none without a pairing`() {
        fun call(read: (Promise) -> Unit): Pair<String?, String?>? {
            val promise = mockk<Promise>(relaxed = true)
            val resolved = mutableListOf<Any?>()
            every { promise.resolve(captureNullable(resolved)) } returns Unit
            read(promise)
            return (resolved.single() as WritableMap?)?.let { it.getString("layers") to it.getString("picked") }
        }
        coEvery { placesApi.mapLayers() } returns Answer.Ok("[1]")
        coEvery { gate.allows() } returns true
        assertNull(call(module::refreshMapLayers))
        assertNull(call(module::getMapLayers))

        stored[KEY_COLOTA_SERVER_URL] = "https://colota.example"
        stored[KEY_COLOTA_DEVICE_TOKEN] = "token"
        coEvery { gate.allows() } returns false
        assertEquals("Nothing was read yet", null to null, call(module::refreshMapLayers))
        coVerify(exactly = 0) { placesApi.mapLayers() }

        coEvery { gate.allows() } returns true
        assertEquals("[1]" to null, call(module::refreshMapLayers))
        assertEquals("[1]" to "a", call { module.pickMapLayer("a", it) })
        assertEquals("[1]" to "a", call(module::getMapLayers))
        assertEquals("[1]" to null, call { module.pickMapLayer(null, it) })
        assertEquals(setOf(KEY_COLOTA_MAP_LAYERS), stored.keys.intersect(setOf(KEY_COLOTA_MAP_LAYERS, KEY_COLOTA_MAP_LAYER)))
    }

    @Test
    fun `a stored list resolves its new version, and another writer's list rejects as 409 for JS to merge`() {
        stored[KEY_COLOTA_SERVER_URL] = "https://colota.example"
        stored[KEY_COLOTA_DEVICE_TOKEN] = "token"
        coEvery { places.store(placesApi, 5, "merged") } returns Answer.Ok(6)
        val storedList = mockk<Promise>(relaxed = true)
        module.storePlaces(5.0, "merged", storedList)
        verify { storedList.resolve(6.0) }

        coEvery { places.store(placesApi, 5, "merged") } returns Answer.Refused(409)
        val conflict = mockk<Promise>(relaxed = true)
        module.storePlaces(5.0, "merged", conflict)
        verify { conflict.reject("E_REFUSED", "409") }

        coEvery { places.store(placesApi, 5, "merged") } returns null
        val notRecording = mockk<Promise>(relaxed = true)
        module.storePlaces(5.0, "merged", notRecording)
        verify { notRecording.reject("E_PLACES", any<String>()) }

        val kept = mockk<Promise>(relaxed = true)
        module.keepSyncedPlaces(6.0, "merged", kept)
        verify { places.keep(6, "merged") }
        verify { kept.resolve(null) }
    }

    @Test
    fun `a live link reaches the screen with its link to share, and a full server says so by its status`() {
        coEvery { live.create(8) } returns Answer.Ok(SharedLink("id", "https://colota.example/#live=id.key", 10, 20))
        val promise = mockk<Promise>(relaxed = true)
        module.createLiveLink(8, promise)
        val shared = slot<WritableMap>()
        verify { promise.resolve(capture(shared)) }
        assertEquals("https://colota.example/#live=id.key", shared.captured.getString("url"))
        assertEquals(20.0, shared.captured.getDouble("endsAt"), 0.0)

        coEvery { live.create(1) } returns Answer.Refused(409)
        val full = mockk<Promise>(relaxed = true)
        module.createLiveLink(1, full)
        verify { full.reject("E_REFUSED", "409") }

        coEvery { live.create(1) } throws IllegalStateException("Not paired")
        val unpaired = mockk<Promise>(relaxed = true)
        module.createLiveLink(1, unpaired)
        verify { unpaired.reject("E_LIVE", "Not paired", any<Throwable>()) }
    }

    @Test
    fun `the running live links are listed with their URLs, and ending one or all ends them through the sharing`() {
        every { live.running() } returns listOf(
            SharedLink("a", "https://s/#live=a.k", 10, 30),
            SharedLink("b", "https://s/#live=b.k", 20, 40)
        )
        val promise = mockk<Promise>(relaxed = true)
        module.getLiveLinks(promise)
        val listed = slot<WritableArray>()
        verify { promise.resolve(capture(listed)) }
        val rows = (0 until listed.captured.size()).map { listed.captured.getMap(it)!! }
        assertEquals(listOf("a", "b"), rows.map { it.getString("id") })
        // The list shares a link again, for one whose share sheet was closed.
        assertEquals("https://s/#live=a.k", rows[0].getString("url"))
        assertEquals(30.0, rows[0].getDouble("endsAt"), 0.0)

        val ended = mockk<Promise>(relaxed = true)
        module.endLiveLink("a", ended)
        verify { live.end("a") }
        verify { ended.resolve(null) }
        val all = mockk<Promise>(relaxed = true)
        module.endLiveLinks(all)
        verify { live.endAll() }
        verify { all.resolve(null) }
    }

    @Test
    fun `a model the server would refuse as a name still pairs`() {
        assertEquals("Pixel7", ColotaServerModule.deviceName(" Pixel\u00007 "))
        assertEquals("Android", ColotaServerModule.deviceName(""))
        assertEquals("Android", ColotaServerModule.deviceName(null))
        assertEquals(100, ColotaServerModule.deviceName("x".repeat(150)).length)
    }

    @Test
    fun `an account is created only after the owner confirmed, so nobody holding the unlocked app makes words`() {
        every { pairing.createAccount() } returns listOf("abandon", "ability")

        coEvery { unlock.unlock("Confirm") } returns false
        val cancelled = mockk<Promise>(relaxed = true)
        module.createAccount("Confirm", cancelled)
        verify { cancelled.reject("E_CANCELLED", any<String>()) }
        verify(exactly = 0) { pairing.createAccount() }

        coEvery { unlock.unlock("Confirm") } returns true
        val created = mockk<Promise>(relaxed = true)
        module.createAccount("Confirm", created)
        verify { created.resolve(JavaOnlyArray.of("abandon", "ability")) }
    }

    @Test
    fun `without a screen lock the words could not be protected, so nobody is asked and nothing is created`() {
        every { unlock.hasScreenLock() } returns false
        val promise = mockk<Promise>(relaxed = true)
        module.createAccount("Confirm", promise)
        verify { promise.reject("E_NO_LOCK", any<String>()) }
        coVerify(exactly = 0) { unlock.unlock(any()) }
        verify(exactly = 0) { pairing.createAccount() }
    }

    @Test
    fun `showing the words again says when this phone has none or the Keystore refused the unlock`() {
        every { pairing.words() } returns null
        val none = mockk<Promise>(relaxed = true)
        module.showWords("Confirm", none)
        verify { none.reject("E_NO_WORDS", any<String>()) }

        every { pairing.words() } throws UserNotAuthenticatedException()
        val refused = mockk<Promise>(relaxed = true)
        module.showWords("Confirm", refused)
        verify { refused.reject("E_ACCOUNT", any<String>(), any<Throwable>()) }
    }

    @Test
    fun `an account with keys from another phone reaches the screen with whether the password alone takes it over`() {
        for (wrapped in listOf(true, false)) {
            coEvery { pairing.accountKeys() } returns Answer.Ok(wrapped)
            val promise = mockk<Promise>(relaxed = true)
            module.accountKeys(promise)
            verify { promise.resolve(JavaOnlyMap.of("wrappedKey", wrapped)) }
        }
        coEvery { pairing.accountKeys() } returns Answer.Ok(null)
        val none = mockk<Promise>(relaxed = true)
        module.accountKeys(none)
        verify { none.resolve(null) }
    }

    private val password = "Lindwurm am Viktualienmarkt"
    private val words = "hamster diagram private dutch cause delay private meat slide toddler razor book happy fancy " +
        "gospel tennis maple dilemma loan word shrug inflict delay length"

    @Test
    fun `the field learns how many words it holds and which aren't recovery words, so a typo shows before restoring`() {
        val typed = mockk<Promise>(relaxed = true)
        module.checkWords("1. hamster, 2. diagram, 3. privat", typed)
        verify {
            typed.resolve(JavaOnlyMap.of("count", 3, "unknown", JavaOnlyArray.of("privat"), "valid", false))
        }

        val complete = mockk<Promise>(relaxed = true)
        module.checkWords(words, complete)
        verify { complete.resolve(JavaOnlyMap.of("count", 24, "unknown", JavaOnlyArray(), "valid", true)) }
    }

    @Test
    fun `words that can't be an account's are refused before the owner is asked to unlock`() {
        val promise = mockk<Promise>(relaxed = true)
        module.restore(words.replace("length", "abandon"), password, "Confirm", promise)
        verify { promise.reject("E_WORDS", any<String>()) }
        coVerify(exactly = 0) { unlock.unlock(any()) }
        coVerify(exactly = 0) { restorer.restore(any(), any()) }
    }

    @Test
    fun `an account is taken over only after the owner confirmed, so nobody holding the unlocked app moves it`() {
        coEvery { unlock.unlock("Confirm") } returns false
        val promise = mockk<Promise>(relaxed = true)
        module.restore(words, password, "Confirm", promise)
        verify { promise.reject("E_CANCELLED", any<String>()) }
        coVerify(exactly = 0) { restorer.restore(any(), any()) }
    }

    @Test
    fun `each restore outcome reaches the screen as its own code, so it can say what to do next`() {
        val seed = RecoveryWords.decode(words)!!
        val outcomes = listOf(
            Answer.Refused(403) to ("E_REFUSED" to "403"),
            Answer.Refused(409) to ("E_REFUSED" to "409"),
            Answer.Retry(503) to ("E_RETRY" to "503")
        )
        for ((answer, rejected) in outcomes) {
            coEvery { restorer.restore(match { it.contentEquals(seed) }, password) } returns answer
            val promise = mockk<Promise>(relaxed = true)
            module.restore(words, password, "Confirm", promise)
            verify { promise.reject(rejected.first, rejected.second) }
        }

        coEvery { restorer.restore(any(), any()) } throws WrongSeed()
        val wrongSeed = mockk<Promise>(relaxed = true)
        module.restore(words, password, "Confirm", wrongSeed)
        verify { wrongSeed.reject("E_WRONG_SEED", any<String>(), any<Throwable>()) }

        coEvery { restorer.restore(any(), any()) } throws IllegalStateException("This phone has an account")
        val own = mockk<Promise>(relaxed = true)
        module.restore(words, password, "Confirm", own)
        verify { own.reject("E_ACCOUNT", "This phone has an account", any<Throwable>()) }

        coEvery { restorer.restore(match { it.contentEquals(seed) }, password) } returns Answer.Ok(Unit)
        val ok = mockk<Promise>(relaxed = true)
        module.restore(words, password, "Confirm", ok)
        verify { ok.resolve(null) }
    }

    @Test
    fun `without words the password alone restores, and the words handed over are wiped after`() {
        coEvery { restorer.restore(null, password) } returns Answer.Ok(Unit)
        val passwordOnly = mockk<Promise>(relaxed = true)
        module.restore("  ", password, "Confirm", passwordOnly)
        verify { passwordOnly.resolve(null) }

        var handed: ByteArray? = null
        coEvery { restorer.restore(any(), password) } answers { handed = firstArg(); Answer.Ok(Unit) }
        module.restore(words, password, "Confirm", mockk(relaxed = true))
        assertTrue(handed!!.all { it == 0.toByte() })
    }

    @Test
    fun `only a removed phone reads as removed, so no network or a rate limit never offers to unpair`() {
        val outcomes = mapOf(
            ColotaUnpairing.State.PAIRED to "paired",
            ColotaUnpairing.State.REMOVED to "removed",
            ColotaUnpairing.State.OUTDATED to "outdated"
        )
        for ((state, wire) in outcomes) {
            val email = "anna@example.com".takeIf { state != ColotaUnpairing.State.REMOVED }
            coEvery { unpairing.state(any()) } returns Answer.Ok(ColotaUnpairing.Pairing(state, email))
            val promise = mockk<Promise>(relaxed = true)
            module.pairingState(promise)
            verify { promise.resolve(JavaOnlyMap.of("state", wire, "email", email)) }
        }
        coEvery { unpairing.state(any()) } returns Answer.RateLimited(60)
        val limited = mockk<Promise>(relaxed = true)
        module.pairingState(limited)
        verify { limited.reject("E_RATE_LIMITED", any<String>()) }
    }

    @Test
    fun `Recents gets no picture of the screen while the recovery words are open, and one again after`() {
        val activity = mockk<Activity>(relaxed = true)
        context.onHostResume(activity)

        module.hideFromRecents(true)
        verify { activity.setRecentsScreenshotEnabled(false) }
        module.hideFromRecents(false)
        verify { activity.setRecentsScreenshotEnabled(true) }
    }

    @Test
    @Config(sdk = [30])
    fun `Android 12 and older have no Recents switch, so asking for it calls nothing`() {
        val activity = mockk<Activity>(relaxed = true)
        context.onHostResume(activity)

        module.hideFromRecents(true)
    }

    @Test
    fun `unpairing tells the screen whether the server confirmed, so it can ask to remove the phone there`() {
        for (confirmed in listOf(true, false)) {
            coEvery { unpairing.unpair() } returns confirmed
            val promise = mockk<Promise>(relaxed = true)
            module.unpair(promise)
            verify { promise.resolve(confirmed) }
        }
        coEvery { unpairing.unpair() } throws IllegalStateException("Keys not cleared")
        val failed = mockk<Promise>(relaxed = true)
        module.unpair(failed)
        verify { failed.reject("E_UNPAIR", "Keys not cleared", any<Throwable>()) }
    }

    @Test
    fun `the sync status reaches the screen with each held result's days, and nothing without an account`() {
        every { sync.status() } returns
            ColotaStatus(1_800_000_000L, ColotaStatus.REFUSED, 409, mapOf("over_quota" to 2))
        val stopped = mockk<Promise>(relaxed = true)
        module.getStatus(stopped)
        verify {
            stopped.resolve(JavaOnlyMap().apply {
                putDouble("uploadedAt", 1_800_000_000.0)
                putString("failure", "refused")
                putInt("httpStatus", 409)
                putMap("held", JavaOnlyMap().apply { putInt("over_quota", 2) })
            })
        }

        every { sync.status() } returns ColotaStatus(null, null, null, emptyMap())
        val fresh = mockk<Promise>(relaxed = true)
        module.getStatus(fresh)
        verify {
            fresh.resolve(JavaOnlyMap().apply {
                putNull("uploadedAt")
                putNull("failure")
                putNull("httpStatus")
                putMap("held", JavaOnlyMap())
            })
        }

        every { sync.status() } returns null
        val unpaired = mockk<Promise>(relaxed = true)
        module.getStatus(unpaired)
        verify { unpaired.resolve(null) }
    }

    @Test
    fun `deleted trips go to the trash by their seconds, and a phone without an account tells the screen`() {
        val ranges = JavaOnlyArray.of(
            JavaOnlyMap.of("start", 100.0, "end", 200.0), JavaOnlyMap.of("start", 300.0, "end", 300.0)
        )
        every { sync.moveToTrash("trip", listOf(100L..200L, 300L..300L)) } returns 12
        val moved = mockk<Promise>(relaxed = true)
        module.moveToTrash("trip", ranges, moved)
        verify { moved.resolve(12) }

        every { sync.moveToTrash(any(), any()) } throws IllegalStateException("No account")
        val failed = mockk<Promise>(relaxed = true)
        module.moveToTrash("trip", ranges, failed)
        verify { failed.reject("E_TRASH", "No account", any<Throwable>()) }
    }

    @Test
    fun `reading in the browser turns on only after the owner confirmed, since it needs the recovery words`() {
        coEvery { browserReading.turnOn("hunter2 hunter2") } returns Answer.Ok(Unit)
        coEvery { unlock.unlock("Confirm") } returns false
        val cancelled = mockk<Promise>(relaxed = true)
        module.turnOnBrowserReading("hunter2 hunter2", "Confirm", cancelled)
        verify { cancelled.reject("E_CANCELLED", any<String>()) }
        coVerify(exactly = 0) { browserReading.turnOn(any()) }

        coEvery { unlock.unlock("Confirm") } returns true
        val turnedOn = mockk<Promise>(relaxed = true)
        module.turnOnBrowserReading("hunter2 hunter2", "Confirm", turnedOn)
        verify { turnedOn.resolve(null) }
    }

    @Test
    fun `a wrong password, no words, a failure and a limit with its wait each reject so the screen tells them apart`() {
        coEvery { browserReading.turnOn("wrong") } returns Answer.Refused(403)
        val wrong = mockk<Promise>(relaxed = true)
        module.turnOnBrowserReading("wrong", "Confirm", wrong)
        verify { wrong.reject("E_REFUSED", "403") }

        coEvery { browserReading.turnOn("any") } returns null
        val noWords = mockk<Promise>(relaxed = true)
        module.turnOnBrowserReading("any", "Confirm", noWords)
        verify { noWords.reject("E_NO_WORDS", any<String>()) }

        coEvery { browserReading.turnOn("fails") } throws IllegalStateException("Not paired")
        val failed = mockk<Promise>(relaxed = true)
        module.turnOnBrowserReading("fails", "Confirm", failed)
        verify { failed.reject("E_ACCOUNT", "Not paired", any<Throwable>()) }

        coEvery { browserReading.turnOn("limited") } returns Answer.RateLimited(840)
        val limited = mockk<Promise>(relaxed = true)
        module.turnOnBrowserReading("limited", "Confirm", limited)
        verify { limited.reject("E_RATE_LIMITED", "840") }
    }

    @Test
    fun `a browser is unlocked only after the owner confirmed, since its seed opens the whole history`() {
        coEvery { phoneUnlock.answer("id", "key") } returns Answer.Ok(Unit)
        coEvery { unlock.unlock("Confirm") } returns false
        val cancelled = mockk<Promise>(relaxed = true)
        module.unlockBrowser("id", "key", "Confirm", cancelled)
        verify { cancelled.reject("E_CANCELLED", any<String>()) }
        coVerify(exactly = 0) { phoneUnlock.answer(any(), any()) }

        coEvery { unlock.unlock("Confirm") } returns true
        val unlocked = mockk<Promise>(relaxed = true)
        module.unlockBrowser("id", "key", "Confirm", unlocked)
        verify { unlocked.resolve(null) }
    }

    @Test
    fun `the browser's name, a code that is gone, no words and a swapped key each reach the screen on their own`() {
        coEvery { phoneUnlock.browser("id") } returns Answer.Ok("Firefox on Linux")
        val named = mockk<Promise>(relaxed = true)
        module.readUnlockRequest("id", named)
        verify { named.resolve("Firefox on Linux") }

        coEvery { phoneUnlock.browser("gone") } returns Answer.Refused(404)
        val gone = mockk<Promise>(relaxed = true)
        module.readUnlockRequest("gone", gone)
        verify { gone.reject("E_REFUSED", "404") }

        coEvery { phoneUnlock.answer("id", "key") } returns null
        val noWords = mockk<Promise>(relaxed = true)
        module.unlockBrowser("id", "key", "Confirm", noWords)
        verify { noWords.reject("E_NO_WORDS", any<String>()) }

        val swap = IllegalStateException("The server handed over another key")
        coEvery { phoneUnlock.answer("id", "swapped") } throws swap
        val swapped = mockk<Promise>(relaxed = true)
        module.unlockBrowser("id", "swapped", "Confirm", swapped)
        verify { swapped.reject("E_ACCOUNT", "The server handed over another key", any<Throwable>()) }
    }
}
