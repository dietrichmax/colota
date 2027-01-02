/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

package com.Colota.bridge

import android.content.Context
import android.content.Intent
import android.os.Build
import com.Colota.data.DatabaseHelper
import com.Colota.service.LocationForegroundService
import com.Colota.colotaserver.Answer
import com.Colota.colotaserver.browser.BrowserReading
import com.Colota.colotaserver.ColotaApi
import com.Colota.colotaserver.keys.ColotaKeys
import com.Colota.colotaserver.pairing.ColotaPairing
import com.Colota.colotaserver.takeover.ColotaRestore
import com.Colota.colotaserver.sync.ColotaSync
import com.Colota.colotaserver.pairing.ColotaUnpairing
import com.Colota.colotaserver.live.LiveSharing
import com.Colota.colotaserver.browser.PhoneUnlock
import com.Colota.colotaserver.live.SharedLink
import com.Colota.colotaserver.maplayers.MapLayers
import com.Colota.colotaserver.pairedClient
import com.Colota.colotaserver.places.AccountPlaces
import com.Colota.colotaserver.keys.RecoveryWords
import com.Colota.colotaserver.takeover.WrongSeed
import com.Colota.sync.http.tls.ClientCertSslContextProvider
import com.Colota.util.AppLogger
import com.Colota.util.SecureStorageHelper
import com.Colota.util.SecureStorageHelper.Companion.KEY_COLOTA_DEVICE_TOKEN
import com.Colota.util.SecureStorageHelper.Companion.KEY_COLOTA_SERVER_URL
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.ReadableArray
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * Pairs this phone with a Colota Server, says which one it is paired with, creates the account, takes one over with
 * the password and, when the server holds no wrapped seed, the recovery words, shows the words, lets a browser read
 * with the password or unlocks it from its QR code, the last five only after [DeviceUnlock] confirmed the owner,
 * shares live links, moves deleted points to the trash, syncs the places list, reads the server's map layers and
 * unpairs.
 */
class ColotaServerModule internal constructor(
    reactContext: ReactApplicationContext,
    private val storage: SecureStorageHelper,
    makePairing: () -> ColotaPairing,
    makeRestore: () -> ColotaRestore,
    makeUnpairing: () -> ColotaUnpairing,
    makeSync: () -> ColotaSync,
    makeBrowserReading: () -> BrowserReading,
    makePhoneUnlock: () -> PhoneUnlock,
    makeLive: () -> LiveSharing,
    makePlaces: () -> AccountPlaces,
    private val unlock: DeviceUnlock,
    private val scope: CoroutineScope,
    private val api: (baseUrl: String, token: String?) -> ColotaApi,
    private val syncGate: SyncGate
) : ReactContextBaseJavaModule(reactContext) {

    constructor(reactContext: ReactApplicationContext) : this(
        reactContext,
        SecureStorageHelper.getInstance(reactContext),
        { pairingFor(reactContext) },
        { restoreFor(reactContext) },
        { unpairingFor(reactContext) },
        { syncFor(reactContext, ColotaKeys.getInstance(reactContext)) },
        { browserReadingFor(reactContext) },
        { phoneUnlockFor(reactContext) },
        { LiveSharing.of(reactContext) { LocationForegroundService.refreshNotification(reactContext) } },
        { AccountPlaces.of(reactContext) },
        DeviceUnlock(reactContext),
        CoroutineScope(Dispatchers.IO + SupervisorJob()),
        apiFor(reactContext),
        SyncGate.of(reactContext)
    )

    companion object {
        private const val TAG = "ColotaServerModule"

        /** The server takes 1 to 100 characters without control characters, which some ROMs' models break. */
        internal fun deviceName(model: String?): String =
            model.orEmpty().filterNot { it.isISOControl() }.trim().take(100).ifEmpty { "Android" }

        private fun pairingFor(context: Context): ColotaPairing {
            val keys = ColotaKeys.getInstance(context)
            return ColotaPairing(SecureStorageHelper.getInstance(context), keys, syncFor(context, keys), apiFor(context))
        }

        private fun restoreFor(context: Context): ColotaRestore {
            val keys = ColotaKeys.getInstance(context)
            return ColotaRestore(SecureStorageHelper.getInstance(context), keys, syncFor(context, keys), apiFor(context))
        }

        private fun unpairingFor(context: Context): ColotaUnpairing {
            val keys = ColotaKeys.getInstance(context)
            return ColotaUnpairing(SecureStorageHelper.getInstance(context), keys, syncFor(context, keys), apiFor(context))
        }

        private fun browserReadingFor(context: Context): BrowserReading {
            val keys = ColotaKeys.getInstance(context)
            return BrowserReading(SecureStorageHelper.getInstance(context), keys, syncFor(context, keys), apiFor(context))
        }

        private fun phoneUnlockFor(context: Context): PhoneUnlock {
            val keys = ColotaKeys.getInstance(context)
            return PhoneUnlock(SecureStorageHelper.getInstance(context), keys, syncFor(context, keys), apiFor(context))
        }

        private fun syncFor(context: Context, keys: ColotaKeys) = ColotaSync(DatabaseHelper.getInstance(context), keys)

        private fun apiFor(context: Context): (String, String?) -> ColotaApi = { url, token ->
            ColotaApi(url, token) { ClientCertSslContextProvider.getInstance(context).get() }
        }
    }

    private val pairing by lazy(makePairing)
    private val restorer by lazy(makeRestore)
    private val unpairing by lazy(makeUnpairing)
    private val sync by lazy(makeSync)
    private val browserReading by lazy(makeBrowserReading)
    private val phoneUnlock by lazy(makePhoneUnlock)
    private val live by lazy(makeLive)
    private val places by lazy(makePlaces)
    private val mapLayers = MapLayers(storage, api)

    override fun getName(): String = "ColotaServerModule"

    override fun invalidate() {
        scope.cancel()
        unlock.release()
        syncGate.release()
        super.invalidate()
    }

    /** The paired server's address, or null while this phone isn't paired. */
    @ReactMethod
    fun getServer(promise: Promise) {
        try {
            promise.resolve(storage.getString(KEY_COLOTA_DEVICE_TOKEN)?.let { storage.getString(KEY_COLOTA_SERVER_URL) })
        } catch (e: Exception) {
            promise.reject("E_SERVER", e.message ?: "Could not read the pairing", e)
        }
    }

    @ReactMethod
    fun pair(serverUrl: String, code: String, promise: Promise) {
        scope.launch {
            try {
                // A JS reload must not drop a token the server has already handed out.
                val answer = withContext(NonCancellable) { pairing.pair(serverUrl, code, deviceName(Build.MODEL)) }
                settle(answer, promise) { null }
            } catch (e: Exception) {
                AppLogger.e(TAG, "Pairing failed", e)
                promise.reject("E_PAIR", e.message ?: "Pairing failed", e)
            }
        }
    }

    /** Whether this phone has an account's words, created here or taken over. */
    @ReactMethod
    fun hasAccount(promise: Promise) {
        scope.launch {
            try {
                promise.resolve(pairing.hasAccount())
            } catch (e: Exception) {
                AppLogger.e(TAG, "Reading the account failed", e)
                promise.reject("E_SERVER", e.message ?: "Could not read the account", e)
            }
        }
    }

    /**
     * How sync stands, as [ColotaStatus] with `uploadedAt` in Unix seconds, or null without an account or while a
     * takeover waits for its switch. Rejects with `E_SERVER`.
     */
    @ReactMethod
    fun getStatus(promise: Promise) {
        scope.launch {
            try {
                val status = sync.status() ?: return@launch promise.resolve(null)
                promise.resolve(Arguments.createMap().apply {
                    status.uploadedAt?.let { putDouble("uploadedAt", it.toDouble()) } ?: putNull("uploadedAt")
                    status.failure?.let { putString("failure", it) } ?: putNull("failure")
                    status.httpStatus?.let { putInt("httpStatus", it) } ?: putNull("httpStatus")
                    val held = Arguments.createMap()
                    status.held.forEach { (result, days) -> held.putInt(result, days) }
                    putMap("held", held)
                })
            } catch (e: Exception) {
                AppLogger.e(TAG, "Reading the sync status failed", e)
                promise.reject("E_SERVER", e.message ?: "Could not read the sync status", e)
            }
        }
    }

    /**
     * Null when the paired account has no keys yet, else `{ wrappedKey }`: whether the server holds the seed wrapped
     * with the password, so the password alone takes the account over and a browser reads with it. Rejects like
     * [pair], or with `E_ACCOUNT`.
     */
    @ReactMethod
    fun accountKeys(promise: Promise) {
        scope.launch {
            try {
                settle(pairing.accountKeys(), promise) { wrapped ->
                    wrapped?.let { Arguments.createMap().apply { putBoolean("wrappedKey", it) } }
                }
            } catch (e: Exception) {
                AppLogger.e(TAG, "Reading the account failed", e)
                promise.reject("E_ACCOUNT", e.message ?: "Could not read the account", e)
            }
        }
    }

    /** Creates the account after an unlock and resolves with its recovery words. */
    @ReactMethod
    fun createAccount(title: String, promise: Promise) = afterUnlock(title, promise) { pairing.createAccount() }

    /** Resolves with the recovery words after an unlock. */
    @ReactMethod
    fun showWords(title: String, promise: Promise) = afterUnlock(title, promise) { pairing.words() }

    /** How [text] reads as recovery words while it is typed: how many words, which are `unknown` and if it is `valid`. */
    @ReactMethod
    fun checkWords(text: String, promise: Promise) {
        val words = RecoveryWords.split(text)
        promise.resolve(Arguments.createMap().apply {
            putInt("count", words.size)
            putArray("unknown", Arguments.createArray().apply { RecoveryWords.unknown(words).forEach(::pushString) })
            putBoolean("valid", RecoveryWords.decode(text) != null)
        })
    }

    /**
     * Takes over the paired account after an unlock with [password] and the recovery words in [text], or with a blank
     * [text] the seed the server holds wrapped with the password. Rejects `E_WORDS` before any unlock when [text] isn't
     * recovery words, like [createAccount] for the unlock, like [pair] for the answer (`E_REFUSED` 403 for a wrong
     * password, 404 for an account without keys or, without words, without a wrapped seed, 409 for a password changed
     * meanwhile), `E_WRONG_SEED` for a seed of another account or `E_ACCOUNT`.
     */
    @ReactMethod
    fun restore(text: String, password: String, title: String, promise: Promise) {
        val words = if (text.isBlank()) null else RecoveryWords.decode(text)
        if (text.isNotBlank() && words == null) return promise.reject("E_WORDS", "Not recovery words")
        scope.launch {
            try {
                if (!unlocked(title, promise)) return@launch
                settle(restorer.restore(words, password), promise) { null }
            } catch (e: WrongSeed) {
                AppLogger.e(TAG, "The seed is not the account's")
                promise.reject("E_WRONG_SEED", e.message ?: "The seed is not the account's", e)
            } catch (e: Exception) {
                AppLogger.e(TAG, "Restoring the account failed", e)
                promise.reject("E_ACCOUNT", e.message ?: "Could not restore the account", e)
            } catch (e: OutOfMemoryError) {
                // Argon2 takes 64 MiB of heap, more than a small phone may have free.
                AppLogger.e(TAG, "Not enough memory to derive the password keys")
                promise.reject("E_ACCOUNT", "Not enough memory", e)
            } finally {
                words?.fill(0)
            }
        }
    }

    /**
     * Stores the seed wrapped with [password] after an unlock, so a browser or a new phone reads with the password.
     * Rejects like [createAccount], or like [pair] for the answer: `E_REFUSED` with 403 for a wrong password and 409
     * for one changed meanwhile. A seed that is not the account's rejects `E_ACCOUNT` before anything is sent.
     */
    @ReactMethod
    fun turnOnBrowserReading(password: String, title: String, promise: Promise) {
        scope.launch {
            try {
                if (!unlocked(title, promise)) return@launch
                val answer = browserReading.turnOn(password)
                    ?: return@launch promise.reject("E_NO_WORDS", "No recovery words on this phone")
                settle(answer, promise) { null }
            } catch (e: Exception) {
                AppLogger.e(TAG, "Storing the wrapped key failed", e)
                promise.reject("E_ACCOUNT", e.message ?: "Could not store the wrapped key", e)
            } catch (e: OutOfMemoryError) {
                // Argon2 takes 64 MiB of heap, more than a small phone may have free.
                AppLogger.e(TAG, "Not enough memory to derive the password keys")
                promise.reject("E_ACCOUNT", "Not enough memory", e)
            }
        }
    }

    /**
     * Keeps a picture of the screen out of Recents while [hide] is set, for the recovery words. Only Android 13 and
     * later can do this, so older versions still show the picture.
     */
    @ReactMethod
    fun hideFromRecents(hide: Boolean) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return
        reactApplicationContext.currentActivity?.setRecentsScreenshotEnabled(!hide)
    }

    /**
     * The name of the browser waiting on unlock request [id], null when its session has none. Rejects like [pair]
     * (`E_REFUSED` 404 for a code that is gone), or with `E_ACCOUNT`.
     */
    @ReactMethod
    fun readUnlockRequest(id: String, promise: Promise) {
        scope.launch {
            try {
                settle(phoneUnlock.browser(id), promise) { it }
            } catch (e: Exception) {
                AppLogger.e(TAG, "Reading the unlock request failed", e)
                promise.reject("E_ACCOUNT", e.message ?: "Could not read the unlock request", e)
            }
        }
    }

    /**
     * Sends the browser of unlock request [id] the account's seed sealed under the code's one-time [key] after an
     * unlock and resolves null. Rejects like [createAccount] for the unlock, `E_NO_WORDS` without a seed, like [pair]
     * for the answer (`E_REFUSED` 404 for a code that is gone) and `E_ACCOUNT` for a seed that is not the account's or
     * a key that isn't one.
     */
    @ReactMethod
    fun unlockBrowser(id: String, key: String, title: String, promise: Promise) {
        scope.launch {
            try {
                if (!unlocked(title, promise)) return@launch
                val answer = phoneUnlock.answer(id, key)
                    ?: return@launch promise.reject("E_NO_WORDS", "No recovery words on this phone")
                settle(answer, promise) { null }
            } catch (e: Exception) {
                AppLogger.e(TAG, "Unlocking the browser failed", e)
                promise.reject("E_ACCOUNT", e.message ?: "Could not unlock the browser", e)
            }
        }
    }

    /**
     * `state` (`paired`, `removed` or `outdated`, as [ColotaUnpairing.State]) and `email`, the account this phone is
     * paired with, null for a removed phone; rejects like [pair], or with `E_ACCOUNT`.
     */
    @ReactMethod
    fun pairingState(promise: Promise) {
        scope.launch {
            try {
                settle(unpairing.state(), promise) {
                    Arguments.createMap().apply {
                        putString("state", it.state.name.lowercase())
                        putString("email", it.email)
                    }
                }
            } catch (e: Exception) {
                AppLogger.e(TAG, "Reading the device failed", e)
                promise.reject("E_ACCOUNT", e.message ?: "Could not read the device", e)
            }
        }
    }

    /**
     * Hands a pass to the service and resolves before it ran. It ignores the sync condition, because the user asked for
     * it, and leaves the queue of the user's own endpoint alone. Rejects with `E_SYNC`.
     */
    @ReactMethod
    fun syncNow(promise: Promise) {
        try {
            check(!DatabaseHelper.isRestoring) { "A backup is being restored" }
            reactApplicationContext.startForegroundService(
                Intent(reactApplicationContext, LocationForegroundService::class.java)
                    .setAction(LocationForegroundService.ACTION_SYNC_COLOTA)
            )
            promise.resolve(null)
        } catch (e: Exception) {
            AppLogger.e(TAG, "Starting the sync failed", e)
            promise.reject("E_SYNC", e.message ?: "Could not start the sync", e)
        }
    }

    /**
     * Moves the points of each of [ranges], `[{ start, end }]` in Unix seconds with both ends included, to the account's
     * trash as an entry of their own; [kind] is `trip` or `point`. Resolves with how many points moved before the
     * server knows, which the next sync tells it, or rejects with `E_TRASH`.
     */
    @ReactMethod
    fun moveToTrash(kind: String, ranges: ReadableArray, promise: Promise) {
        val seconds = (0 until ranges.size()).mapNotNull(ranges::getMap)
            .map { it.getDouble("start").toLong()..it.getDouble("end").toLong() }
        scope.launch {
            try {
                val moved = sync.moveToTrash(kind, seconds)
                if (moved > 0) LocationForegroundService.refreshNotification(reactApplicationContext)
                promise.resolve(moved)
            } catch (e: Exception) {
                AppLogger.e(TAG, "Moving to the trash failed", e)
                promise.reject("E_TRASH", e.message ?: "Could not move to the trash", e)
            }
        }
    }

    /**
     * Unpairs and deletes this phone's Colota Server keys and recovery words, also when the server can't be reached.
     * Resolves with whether the server confirmed, or rejects with `E_UNPAIR`.
     */
    @ReactMethod
    fun unpair(promise: Promise) {
        scope.launch {
            try {
                // A JS reload must not leave the keys behind a token the server has already dropped.
                promise.resolve(withContext(NonCancellable) { unpairing.unpair() })
            } catch (e: Exception) {
                AppLogger.e(TAG, "Unpairing failed", e)
                promise.reject("E_UNPAIR", e.message ?: "Unpairing failed", e)
            }
        }
    }

    /**
     * A live link for [hours] (1, 8 or 24) that shares the points recorded from now on, as `{ id, url, createdAt,
     * endsAt }` with the times in Unix seconds. Rejects like [pair] for the answer (`E_REFUSED` 409 while 3 of the
     * user's links run) or with `E_LIVE`.
     */
    @ReactMethod
    fun createLiveLink(hours: Int, promise: Promise) {
        scope.launch {
            try {
                // A JS reload must not drop a link the server already created, whose key exists only here.
                val answer = withContext(NonCancellable) { live.create(hours) }
                settle(answer, promise) { it.toMap() }
            } catch (e: Exception) {
                AppLogger.e(TAG, "Creating a live link failed", e)
                promise.reject("E_LIVE", e.message ?: "Could not create the live link", e)
            }
        }
    }

    /** The running live links as `[{ id, url, createdAt, endsAt }]` in Unix seconds, oldest first. Rejects with `E_LIVE`. */
    @ReactMethod
    fun getLiveLinks(promise: Promise) {
        scope.launch {
            try {
                promise.resolve(Arguments.createArray().apply { live.running().forEach { pushMap(it.toMap()) } })
            } catch (e: Exception) {
                AppLogger.e(TAG, "Reading the live links failed", e)
                promise.reject("E_LIVE", e.message ?: "Could not read the live links", e)
            }
        }
    }

    /**
     * Stops sending to live link [id] at once and queues its end on the server, so it resolves before the server knows.
     * Rejects with `E_LIVE`.
     */
    @ReactMethod
    fun endLiveLink(id: String, promise: Promise) = ending(promise) { live.end(id) }

    @ReactMethod
    fun endLiveLinks(promise: Promise) = ending(promise) { live.endAll() }

    /**
     * The account's places list on the server and the one this phone synced last, as `{ version, list, syncedVersion,
     * synced }` with the lists as JSON, null before the first write. Null while this phone doesn't record to the
     * account or the settings keep sync off now. Rejects like [pair] or with `E_PLACES`, also for a list the account's
     * key doesn't open, which nothing may write over.
     */
    @ReactMethod
    fun pullPlaces(promise: Promise) = placesCall(promise) {
        val client = storage.pairedClient(api)?.takeIf { syncGate.allows() }
        val answer = client?.let { places.pull(it) } ?: return@placesCall promise.resolve(null)
        settle(answer, promise) { pulled ->
            Arguments.createMap().apply {
                putDouble("version", pulled.version.toDouble())
                putString("list", pulled.list)
                putDouble("syncedVersion", pulled.synced.version.toDouble())
                putString("synced", pulled.synced.list)
            }
        }
    }

    /**
     * Stores the places JSON [list] on the server's list read at [version] and resolves the new version. Rejects like
     * [pair] (`E_REFUSED` 409 when another writer stored a list since) or with `E_PLACES`.
     */
    @ReactMethod
    fun storePlaces(version: Double, list: String, promise: Promise) = placesCall(promise) {
        val answer = storage.pairedClient(api)?.let { places.store(it, version.toLong(), list) }
            ?: return@placesCall promise.reject("E_PLACES", "This phone doesn't record to the account")
        settle(answer, promise) { it.toDouble() }
    }

    /** Keeps [list] as the places list the server holds at [version]. Rejects with `E_PLACES`. */
    @ReactMethod
    fun keepSyncedPlaces(version: Double, list: String, promise: Promise) = placesCall(promise) {
        places.keep(version.toLong(), list)
        promise.resolve(null)
    }

    private fun placesCall(promise: Promise, run: suspend () -> Unit) {
        scope.launch {
            try {
                run()
            } catch (e: Exception) {
                AppLogger.e(TAG, "Syncing the places failed", e)
                promise.reject("E_PLACES", e.message ?: "Could not sync the places", e)
            }
        }
    }

    /**
     * The server's map layers as this phone read them last, as `{ layers, picked }`: a JSON array, null before the first
     * read, and the ID of the layer picked here, null for the basemap. Null while this phone isn't paired. Rejects with
     * `E_LAYERS`.
     */
    @ReactMethod
    fun getMapLayers(promise: Promise) = layersCall(promise) { }

    /** Reads the layers from the server while the settings allow a sync now, then resolves like [getMapLayers]. */
    @ReactMethod
    fun refreshMapLayers(promise: Promise) = layersCall(promise) { if (syncGate.allows()) mapLayers.refresh() }

    /** Shows layer [id] on this phone, or the basemap without one. Resolves like [getMapLayers]. */
    @ReactMethod
    fun pickMapLayer(id: String?, promise: Promise) = layersCall(promise) { mapLayers.pick(id) }

    private fun layersCall(promise: Promise, run: suspend () -> Unit) {
        scope.launch {
            try {
                if (storage.getString(KEY_COLOTA_DEVICE_TOKEN) != null) run()
                // Read again, since the phone can be unpaired meanwhile.
                if (storage.getString(KEY_COLOTA_DEVICE_TOKEN) == null) return@launch promise.resolve(null)
                val stored = mapLayers.stored()
                promise.resolve(Arguments.createMap().apply {
                    putString("layers", stored.layers)
                    putString("picked", stored.picked)
                })
            } catch (e: Exception) {
                AppLogger.e(TAG, "Reading the map layers failed", e)
                promise.reject("E_LAYERS", e.message ?: "Could not read the map layers", e)
            }
        }
    }

    private fun SharedLink.toMap() = Arguments.createMap().apply {
        putString("id", id)
        putString("url", url)
        putDouble("createdAt", createdAt.toDouble())
        putDouble("endsAt", endsAt.toDouble())
    }

    private fun ending(promise: Promise, end: () -> Unit) {
        scope.launch {
            try {
                end()
                promise.resolve(null)
            } catch (e: Exception) {
                AppLogger.e(TAG, "Ending a live link failed", e)
                promise.reject("E_LIVE", e.message ?: "Could not end the live link", e)
            }
        }
    }

    /** Whether the owner confirmed; rejects with `E_NO_LOCK` without a screen lock or `E_CANCELLED` otherwise. */
    private suspend fun unlocked(title: String, promise: Promise): Boolean {
        when {
            !unlock.hasScreenLock() -> promise.reject("E_NO_LOCK", "No screen lock")
            !unlock.unlock(title) -> promise.reject("E_CANCELLED", "Not confirmed")
            else -> return true
        }
        return false
    }

    /**
     * Rejects like [unlocked], with `E_NO_WORDS` when [read] finds none and `E_ACCOUNT` on any other failure, for
     * example an unlock the Keystore didn't take.
     */
    private fun afterUnlock(title: String, promise: Promise, read: () -> List<String>?) {
        scope.launch {
            try {
                if (!unlocked(title, promise)) return@launch
                val words = read() ?: return@launch promise.reject("E_NO_WORDS", "No recovery words on this phone")
                promise.resolve(Arguments.createArray().apply { words.forEach(::pushString) })
            } catch (e: Exception) {
                AppLogger.e(TAG, "Recovery words failed", e)
                promise.reject("E_ACCOUNT", e.message ?: "Could not open the recovery words", e)
            }
        }
    }

    private fun <T> settle(answer: Answer<T>, promise: Promise, value: (T) -> Any?) {
        when (answer) {
            is Answer.Ok -> promise.resolve(value(answer.value))
            is Answer.Refused -> promise.reject("E_REFUSED", answer.status.toString())
            // The wait in seconds when the server gave one, so the screen can say how long.
            is Answer.RateLimited ->
                promise.reject("E_RATE_LIMITED", answer.retryAfterSeconds?.toString() ?: "Too many attempts")
            is Answer.Retry -> promise.reject(if (answer.untrusted) "E_UNTRUSTED" else "E_RETRY", answer.status.toString())
        }
    }
}
