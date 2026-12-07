/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

package com.Colota.bridge

import android.content.Context
import android.os.Build
import com.Colota.data.DatabaseHelper
import com.Colota.sync.colota.Answer
import com.Colota.sync.colota.BrowserReading
import com.Colota.sync.colota.ColotaApi
import com.Colota.sync.colota.ColotaKeys
import com.Colota.sync.colota.ColotaPairing
import com.Colota.sync.colota.ColotaRestore
import com.Colota.sync.colota.ColotaSync
import com.Colota.sync.colota.ColotaUnpairing
import com.Colota.sync.colota.HistoryMismatch
import com.Colota.sync.colota.PhoneUnlock
import com.Colota.sync.colota.RecoveryWords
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
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * Pairs this phone with a Colota Server, says which one it is paired with, creates the account, takes one over with its
 * recovery words and shows them, lets a browser read with the password or unlocks it from its QR code, the last five
 * only after [DeviceUnlock] confirmed the owner, and unpairs.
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
    private val unlock: DeviceUnlock,
    private val scope: CoroutineScope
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
        DeviceUnlock(reactContext),
        CoroutineScope(Dispatchers.IO + SupervisorJob())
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

    override fun getName(): String = "ColotaServerModule"

    override fun invalidate() {
        scope.cancel()
        unlock.release()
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

    /** Whether the paired account has keys from another phone; rejects like [pair], or with `E_ACCOUNT`. */
    @ReactMethod
    fun accountHasKeys(promise: Promise) {
        scope.launch {
            try {
                settle(pairing.accountHasKeys(), promise) { it }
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
     * Takes over the paired account with the recovery words in [text] after an unlock. Rejects `E_WORDS` before any
     * unlock, like [createAccount] for the unlock, like [pair] for the answer, `E_HISTORY` or `E_ACCOUNT`.
     */
    @ReactMethod
    fun restore(text: String, title: String, promise: Promise) {
        val entropy = RecoveryWords.decode(text) ?: return promise.reject("E_WORDS", "Not recovery words")
        scope.launch {
            try {
                if (!unlocked(title, promise)) return@launch
                settle(restorer.restore(entropy), promise) { null }
            } catch (e: HistoryMismatch) {
                AppLogger.e(TAG, "The server's history doesn't match the words", e)
                promise.reject("E_HISTORY", e.message ?: "The history doesn't match", e)
            } catch (e: Exception) {
                AppLogger.e(TAG, "Restoring the account failed", e)
                promise.reject("E_ACCOUNT", e.message ?: "Could not restore the account", e)
            }
        }
    }

    /**
     * Whether the server holds the recovery key wrapped with the password, so the screen asks for it while it doesn't;
     * null before the server took the card. Rejects like [pair], or with `E_ACCOUNT`.
     */
    @ReactMethod
    fun hasWrappedKey(promise: Promise) {
        scope.launch {
            try {
                val answer = browserReading.stored() ?: return@launch promise.resolve(null)
                settle(answer, promise) { it }
            } catch (e: Exception) {
                AppLogger.e(TAG, "Reading the account failed", e)
                promise.reject("E_ACCOUNT", e.message ?: "Could not read the account", e)
            }
        }
    }

    /**
     * Stores the recovery key wrapped with [password] after an unlock, so a browser reads with the password. Rejects
     * like [createAccount], or like [pair] for the answer: `E_REFUSED` with 403 for a wrong password and 409 for one
     * changed meanwhile. Words that are not the account's reject `E_ACCOUNT` before anything is sent.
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
     * The name of the browser waiting on unlock request [id], null when its session has none, once the server hands
     * over the key [key] names. Rejects like [pair] (`E_REFUSED` 404 for a code that is gone), or with `E_ACCOUNT`.
     */
    @ReactMethod
    fun readUnlockRequest(id: String, key: String, promise: Promise) {
        scope.launch {
            try {
                settle(phoneUnlock.browser(id, key), promise) { it }
            } catch (e: Exception) {
                AppLogger.e(TAG, "Reading the unlock request failed", e)
                promise.reject("E_ACCOUNT", e.message ?: "Could not read the unlock request", e)
            }
        }
    }

    /**
     * Sends the browser of unlock request [id] the recovery seed after an unlock and resolves null. Rejects like
     * [createAccount] for the unlock, `E_NO_WORDS` without words, like [pair] for the answer (`E_REFUSED` 404 for a code
     * that is gone) and `E_ACCOUNT` for words that are not the account's or a key the code doesn't name.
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

    /** Whether the server removed this phone or another phone took over; rejects like [pair], or with `E_ACCOUNT`. */
    @ReactMethod
    fun isRemoved(promise: Promise) {
        scope.launch {
            try {
                settle(unpairing.removed(), promise) { it }
            } catch (e: Exception) {
                AppLogger.e(TAG, "Reading the device failed", e)
                promise.reject("E_ACCOUNT", e.message ?: "Could not read the device", e)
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
