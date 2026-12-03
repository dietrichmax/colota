/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

package com.Colota.bridge

import android.content.Context
import android.os.Build
import com.Colota.data.DatabaseHelper
import com.Colota.sync.colota.Answer
import com.Colota.sync.colota.ColotaApi
import com.Colota.sync.colota.ColotaKeys
import com.Colota.sync.colota.ColotaPairing
import com.Colota.sync.colota.ColotaSync
import com.Colota.sync.http.tls.ClientCertSslContextProvider
import com.Colota.util.AppLogger
import com.Colota.util.SecureStorageHelper
import com.Colota.util.SecureStorageHelper.Companion.KEY_COLOTA_DEVICE_TOKEN
import com.Colota.util.SecureStorageHelper.Companion.KEY_COLOTA_SERVER_URL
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

/** Pairs this phone with a Colota Server and says which one it is paired with. */
class ColotaServerModule internal constructor(
    reactContext: ReactApplicationContext,
    private val storage: SecureStorageHelper,
    makePairing: () -> ColotaPairing,
    private val scope: CoroutineScope
) : ReactContextBaseJavaModule(reactContext) {

    constructor(reactContext: ReactApplicationContext) : this(
        reactContext,
        SecureStorageHelper.getInstance(reactContext),
        { pairingFor(reactContext) },
        CoroutineScope(Dispatchers.IO + SupervisorJob())
    )

    companion object {
        private const val TAG = "ColotaServerModule"

        /** The server takes 1 to 100 characters without control characters, which some ROMs' models break. */
        internal fun deviceName(model: String?): String =
            model.orEmpty().filterNot { it.isISOControl() }.trim().take(100).ifEmpty { "Android" }

        private fun pairingFor(context: Context): ColotaPairing {
            val keys = ColotaKeys.getInstance(context)
            return ColotaPairing(
                SecureStorageHelper.getInstance(context),
                keys,
                ColotaSync(DatabaseHelper.getInstance(context), keys)
            ) { url, token -> ColotaApi(url, token) { ClientCertSslContextProvider.getInstance(context).get() } }
        }
    }

    private val pairing by lazy(makePairing)

    override fun getName(): String = "ColotaServerModule"

    override fun invalidate() {
        scope.cancel()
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
                when (answer) {
                    is Answer.Ok -> promise.resolve(null)
                    is Answer.Refused -> promise.reject("E_REFUSED", answer.status.toString())
                    is Answer.RateLimited -> promise.reject("E_RATE_LIMITED", "Too many attempts")
                    is Answer.Retry -> promise.reject("E_RETRY", answer.status.toString())
                }
            } catch (e: Exception) {
                AppLogger.e(TAG, "Pairing failed", e)
                promise.reject("E_PAIR", e.message ?: "Pairing failed", e)
            }
        }
    }
}
