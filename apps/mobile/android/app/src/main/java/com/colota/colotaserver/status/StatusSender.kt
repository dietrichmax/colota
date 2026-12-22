/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

package com.Colota.colotaserver.status

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import androidx.annotation.VisibleForTesting
import androidx.core.content.ContextCompat
import com.Colota.BuildConfig
import com.Colota.colotaserver.Answer
import com.Colota.colotaserver.ColotaApi
import com.Colota.colotaserver.blocks.PointRows
import com.Colota.colotaserver.format.ColotaObjects
import com.Colota.colotaserver.format.DeviceStatus
import com.Colota.colotaserver.keys.ColotaKeys
import com.Colota.colotaserver.sync.ColotaState
import com.Colota.data.DatabaseHelper
import com.Colota.data.SettingsKeys
import com.Colota.util.AppLogger
import com.Colota.util.DeviceInfoHelper
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlin.coroutines.cancellation.CancellationException

/**
 * Sends the phone's [DeviceStatus], sealed under the block key for its server device ID, unless it already sent the
 * same one for the same phone ID less than [REFRESH_MS] ago. One send at a time across instances, so an older status
 * never lands last.
 */
class StatusSender(
    private val db: DatabaseHelper,
    private val keys: ColotaKeys,
    private val phone: () -> PhoneFacts,
    private val clock: () -> Long = System::currentTimeMillis
) {

    /** What Android says about the phone and Colota's permissions. */
    data class PhoneFacts(
        val model: String,
        val android: String,
        val app: String,
        val locationOn: Boolean,
        val locationAlways: Boolean,
        val locationPrecise: Boolean,
        val batteryOptimized: Boolean
    )

    companion object {
        private const val TAG = "StatusSender"
        internal const val REFRESH_MS = 6 * 60 * 60 * 1000L
        private val SENDING = Mutex()

        fun of(context: Context) =
            StatusSender(DatabaseHelper.getInstance(context), ColotaKeys.getInstance(context), { facts(context) })

        @VisibleForTesting
        internal fun facts(context: Context): PhoneFacts {
            fun granted(permission: String) =
                ContextCompat.checkSelfPermission(context, permission) == PackageManager.PERMISSION_GRANTED
            val always = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                granted(Manifest.permission.ACCESS_BACKGROUND_LOCATION)
            } else {
                granted(Manifest.permission.ACCESS_FINE_LOCATION) || granted(Manifest.permission.ACCESS_COARSE_LOCATION)
            }
            val device = DeviceInfoHelper(context)
            return PhoneFacts(
                Build.MODEL, Build.VERSION.RELEASE, BuildConfig.VERSION_NAME,
                locationOn = device.isLocationEnabled(),
                locationAlways = always,
                locationPrecise = granted(Manifest.permission.ACCESS_FINE_LOCATION),
                batteryOptimized = !device.isIgnoringBatteryOptimizations()
            )
        }
    }

    private var sentFor: String? = null
    private var sent: DeviceStatus? = null
    private var sentAt = 0L

    /** The newest locations id, so a pass counts only the points recorded before it as unsent. */
    fun newestId(): Long = PointRows.newestId(db.readableDatabase)

    /**
     * Sends the status with the points up to locations id [upTo] as unsent. Null when there is nothing to send: no
     * sync state, no block key for it or the same status sent lately. Never throws but a cancel.
     */
    suspend fun send(client: ColotaApi, upTo: Long): Answer<Unit>? = SENDING.withLock {
        try {
            val (phoneId, status, blockKey) = withContext(Dispatchers.IO) { read(upTo) } ?: return@withLock null
            if (phoneId == sentFor && status == sent && clock() - sentAt < REFRESH_MS) return@withLock null
            val answer = store(client, status, blockKey)
            if (answer is Answer.Ok) {
                sentFor = phoneId
                sent = status
                sentAt = clock()
            } else {
                AppLogger.w(TAG, "Status not stored: $answer")
            }
            answer
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            AppLogger.e(TAG, "Sending the status failed", e)
            Answer.Retry(0)
        }
    }

    private fun read(upTo: Long): Triple<String, DeviceStatus, ByteArray>? {
        val database = db.readableDatabase
        val account = ColotaState.account(database) ?: return null
        val blockKey = keys.blockKey(account.keyCheck) ?: return null
        val (unsent, since) = UnsentPoints.read(database, upTo)
        val facts = phone()
        val tracking = db.getSetting(SettingsKeys.TRACKING_ENABLED, "false") == "true"
        val status = DeviceStatus(
            facts.model, facts.android, facts.app, tracking, facts.locationOn, facts.locationAlways,
            facts.locationPrecise, facts.batteryOptimized, unsent, since
        )
        return Triple(account.device, status, blockKey)
    }

    private suspend fun store(client: ColotaApi, status: DeviceStatus, blockKey: ByteArray): Answer<Unit> {
        val id = when (val device = client.device()) {
            is Answer.Ok -> device.value.id
            is Answer.Refused -> return device
            is Answer.RateLimited -> return device
            is Answer.Retry -> return device
        }
        return client.storeStatus(ColotaObjects.sealStatus(id, status.plaintext(clock() / 1000), blockKey))
    }
}
