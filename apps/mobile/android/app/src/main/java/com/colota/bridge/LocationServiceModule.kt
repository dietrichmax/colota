/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */
 
package com.Colota.bridge

import android.annotation.SuppressLint
import android.app.Activity
import android.bluetooth.BluetoothManager
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import androidx.core.content.ContextCompat
import com.Colota.BuildConfig
import com.Colota.data.DatabaseHelper
import com.Colota.data.GeofenceHelper
import com.Colota.data.ProfileHelper
import com.Colota.data.getDailyStats
import com.Colota.data.readPlaces
import com.Colota.data.replacePlaces
import com.Colota.service.LocationForegroundService
import com.Colota.data.SettingsKeys
import com.Colota.service.ProfileConstants
import com.Colota.service.ServiceConfig
import com.Colota.service.TrackingWatchdogScheduler
import com.Colota.service.getDoubleOrNull
import com.Colota.service.getIntOrNull
import com.Colota.service.getStringOrNull
import com.Colota.service.getBooleanOrNull
import com.Colota.sync.SyncState
import com.Colota.network.NetworkMonitor
import com.Colota.sync.http.UrlSafety
import com.Colota.util.DeviceInfoHelper
import com.Colota.export.AutoExportConfig
import com.Colota.export.AutoExportScheduler
import com.Colota.export.AutoExportWorker
import com.Colota.export.ExportConverters
import com.Colota.export.ExportFilenames
import com.Colota.export.TripConverters
import com.Colota.export.TripExport
import com.Colota.util.AppFileLogger
import com.Colota.util.CrashReport
import com.Colota.util.FileOperations
import com.Colota.util.LogExportMerger
import com.Colota.util.AppLogger
import com.Colota.util.SecureStorageHelper
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.BaseActivityEventListener
import com.facebook.react.bridge.LifecycleEventListener
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.ReadableArray
import com.facebook.react.bridge.ReadableMap
import com.facebook.react.bridge.WritableMap
import com.facebook.react.modules.core.DeviceEventManagerModule
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import android.os.Build
import android.os.Environment
import android.os.StatFs
import java.lang.ref.WeakReference

/**
 * React Native bridge module for managing the Location Service.
 * Acts as the middleware between the JS UI and the Native Foreground Service/Database.
 */
class LocationServiceModule(reactContext: ReactApplicationContext) :
    ReactContextBaseJavaModule(reactContext), 
    LifecycleEventListener { 

    // Resolved on each access so a restore that nulls the singleton can't leave this
    // module pointing at the closed pre-restore helper between swap and React reload.
    private val dbHelper get() = DatabaseHelper.getInstance(reactApplicationContext)
    private val fileOps = FileOperations(reactContext)
    private val deviceInfo = DeviceInfoHelper(reactContext)
    private val geofenceHelper = GeofenceHelper(reactContext)
    private val profileHelper = ProfileHelper(reactContext)
    private val secureStorage = SecureStorageHelper.getInstance(reactContext)
    private val networkMonitor = NetworkMonitor(reactContext)

    private val moduleScope = CoroutineScope(Dispatchers.IO + SupervisorJob())

    // Parallel month scans can take every pooled connection, the writer's included.
    private val monthScanMutex = Mutex()

    // @ReactMethod writes, onActivityResult reads on the main thread - CAS prevents double-pick races.
    private val safPickerPromise = java.util.concurrent.atomic.AtomicReference<Promise?>(null)
    private val SAF_PICKER_REQUEST = 9002

    private val chargingReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            when (intent?.action) {
                Intent.ACTION_POWER_CONNECTED -> handleChargingChange(true)
                Intent.ACTION_POWER_DISCONNECTED -> handleChargingChange(false)
            }
        }
    }
    private var chargingReceiverRegistered = false

    private val activityEventListener = object : BaseActivityEventListener() {
        override fun onActivityResult(activity: Activity, requestCode: Int, resultCode: Int, data: Intent?) {
            if (requestCode != SAF_PICKER_REQUEST) return
            val promise = safPickerPromise.getAndSet(null) ?: return
            if (resultCode != Activity.RESULT_OK || data?.data == null) {
                promise.resolve(null)
                return
            }
            val uri = data.data!!
            val flags = Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION
            reactApplicationContext.contentResolver.takePersistableUriPermission(uri, flags)
            promise.resolve(uri.toString())
        }
    }

    init {
        reactContextRef = WeakReference(reactContext)
        reactContext.addLifecycleEventListener(this)
        reactContext.addActivityEventListener(activityEventListener)
    }

    companion object {
        private const val TAG = "LocationServiceModule"

        /** A debug flag outside Settings, so it goes through saveSetting and no ServiceConfig parser. */
        private const val SETTING_LOG_STARTED_AT = "debugFileLoggingStartedAt"

        /** JS config key -> secure storage key mapping for saveAuthConfig. */
        private val AUTH_CONFIG_KEYS = listOf(
            "authType" to SecureStorageHelper.KEY_AUTH_TYPE,
            "username" to SecureStorageHelper.KEY_USERNAME,
            "password" to SecureStorageHelper.KEY_PASSWORD,
            "bearerToken" to SecureStorageHelper.KEY_BEARER_TOKEN,
            "customHeaders" to SecureStorageHelper.KEY_CUSTOM_HEADERS,
        )

        private var reactContextRef: WeakReference<ReactApplicationContext> = WeakReference(null)
        
        @Volatile
        private var isAppInForeground: Boolean = true

        @Volatile
        private var activeProfileName: String? = null

        @Volatile
        private var activeProfileId: Int? = null

        private inline fun emit(event: String, build: WritableMap.() -> Unit): Boolean {
            val context = reactContextRef.get() ?: return false
            if (!context.hasActiveReactInstance()) return false
            return try {
                val params = Arguments.createMap().apply(build)
                context.getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
                    .emit(event, params)
                true
            } catch (e: Exception) {
                AppLogger.e(TAG, "Failed to send $event", e)
                false
            }
        }

        /** Skips when app is backgrounded to avoid unnecessary bridge overhead. */
        @JvmStatic
        fun sendLocationEvent(location: android.location.Location, battery: Int, batteryStatus: Int): Boolean {
            if (!isAppInForeground) return false
            return emit("onLocationUpdate") {
                putDouble("latitude", location.latitude)
                putDouble("longitude", location.longitude)
                putDouble("accuracy", location.accuracy.toDouble())
                if (location.hasAltitude()) putDouble("altitude", location.altitude) else putNull("altitude")
                if (location.hasSpeed()) putDouble("speed", location.speed.toDouble()) else putNull("speed")
                putDouble("bearing", if (location.hasBearing()) location.bearing.toDouble() else 0.0)
                putDouble("timestamp", location.time.toDouble())
                putInt("battery", battery)
                putInt("batteryStatus", batteryStatus)
            }
        }

        /** Fires when the service stops without the JS bridge initiating it. */
        @JvmStatic
        fun sendTrackingStoppedEvent(reason: String): Boolean =
            emit("onTrackingStopped") { putString("reason", reason) }

        /** Fires when the service starts without the JS bridge initiating it. */
        @JvmStatic
        fun sendTrackingStartedEvent(reason: String): Boolean =
            emit("onTrackingStarted") { putString("reason", reason) }

        /** Fires after each Colota Server pass; `ColotaServerModule.getStatus` says how it ended. */
        @JvmStatic
        fun sendColotaSyncEvent(): Boolean = emit("onColotaSync") {}

        /** Only fires after 3+ consecutive sync failures, see SyncManager.startPeriodicSync(). */
        @JvmStatic
        fun sendSyncErrorEvent(message: String, queuedCount: Int): Boolean =
            emit("onSyncError") {
                putString("message", message)
                putInt("queuedCount", queuedCount)
            }

        @JvmStatic
        fun sendProfileSwitchEvent(profileName: String?, profileId: Int?): Boolean {
            activeProfileName = profileName
            activeProfileId = profileId
            return emit("onProfileSwitch") {
                if (profileName != null) putString("profileName", profileName) else putNull("profileName")
                if (profileId != null) putInt("profileId", profileId) else putNull("profileId")
                putBoolean("isDefault", profileName == null)
            }
        }

        /** The detached rewrite after a bulk delete has finished, so any size read before it is stale. */
        @JvmStatic
        fun sendDatabaseCompactedEvent(success: Boolean): Boolean =
            emit("onDatabaseCompacted") { putBoolean("success", success) }

        /** `remaining` is present only on the event that ends a pass, and is what says the pass ended. */
        @JvmStatic
        fun sendSyncProgressEvent(sent: Int, failed: Int, total: Int, remaining: Int? = null, retryAfterSeconds: Long? = null): Boolean =
            emit("onSyncProgress") {
                putInt("sent", sent)
                putInt("failed", failed)
                putInt("total", total)
                if (remaining != null) putInt("remaining", remaining)
                if (retryAfterSeconds != null) putInt("retryAfterSeconds", retryAfterSeconds.toInt())
            }

        @JvmStatic
        fun sendAutoExportEvent(success: Boolean, fileName: String?, rowCount: Int, error: String?): Boolean =
            emit("onAutoExportComplete") {
                putBoolean("success", success)
                if (fileName != null) putString("fileName", fileName) else putNull("fileName")
                putInt("rowCount", rowCount)
                if (error != null) putString("error", error) else putNull("error")
            }

        @JvmStatic
        fun sendPauseZoneEvent(entered: Boolean, zoneName: String?, pauseReason: String? = null): Boolean =
            emit("onPauseZoneChange") {
                putBoolean("entered", entered)
                putString("zoneName", zoneName)
                putString("pauseReason", pauseReason)
            }

        @JvmStatic
        fun sendChargingStateEvent(isPlugged: Boolean): Boolean =
            emit("onChargingStateChanged") { putBoolean("isPlugged", isPlugged) }

        @JvmStatic
        fun sendLocationStateEvent(locationEnabled: Boolean): Boolean =
            emit("onLocationStateChanged") { putBoolean("locationEnabled", locationEnabled) }
    }

    override fun getName(): String = "LocationServiceModule"

    override fun onHostResume() {
        AppLogger.i(TAG, "RN host resumed (app foregrounded)")
        isAppInForeground = true
        registerChargingReceiver()
    }

    override fun onHostPause() {
        AppLogger.i(TAG, "RN host paused (app backgrounded)")
        isAppInForeground = false
        unregisterChargingReceiver()
    }

    override fun onHostDestroy() {
        AppLogger.i(TAG, "RN host destroyed")
        isAppInForeground = false
        unregisterChargingReceiver()
    }

    internal fun handleChargingChange(isPlugged: Boolean) {
        AppLogger.d(TAG, "Power state changed: plugged=$isPlugged")
        // Cache invalidation needed because DeviceInfoHelper caches battery status
        // for 60s; without this the dashboard re-poll could see stale "discharging".
        deviceInfo.invalidateBatteryCache()
        sendChargingStateEvent(isPlugged)
    }

    internal fun resyncChargingState() {
        handleChargingChange(deviceInfo.isPluggedIn())
    }

    internal fun registerChargingReceiver() {
        if (chargingReceiverRegistered) return
        val filter = IntentFilter().apply {
            addAction(Intent.ACTION_POWER_CONNECTED)
            addAction(Intent.ACTION_POWER_DISCONNECTED)
        }
        ContextCompat.registerReceiver(
            reactApplicationContext,
            chargingReceiver,
            filter,
            ContextCompat.RECEIVER_NOT_EXPORTED
        )
        chargingReceiverRegistered = true
        // Power broadcasts aren't sticky; resync on resume to catch plug events
        // that happened while backgrounded. Receiver-vs-resync race here is
        // benign because the JS handler (re-poll isBatteryCritical) is idempotent.
        resyncChargingState()
    }

    internal fun unregisterChargingReceiver() {
        if (!chargingReceiverRegistered) return
        try {
            reactApplicationContext.unregisterReceiver(chargingReceiver)
        } catch (e: IllegalArgumentException) {
            AppLogger.w(TAG, "Charging receiver was not registered: ${e.message}")
        }
        chargingReceiverRegistered = false
    }

    override fun invalidate() {
        moduleScope.cancel()
        networkMonitor.destroy()
        reactContextRef.clear()
        super.invalidate()
    }


    /** Runs [operation] on Dispatchers.IO and resolves/rejects the JS promise. */
    private fun executeAsync(promise: Promise, operation: suspend () -> Any?) =
        moduleScope.launchForPromise(promise, TAG, "DB_ERROR", "Database operation failed", operation)

    @ReactMethod
    fun startService(config: ReadableMap, promise: Promise) {
        AppLogger.d(TAG, "Starting Service with config")

        // JS logging never reaches the exported log, so record here that this start is a
        // recovery - otherwise a report of "it stopped recording" shows the restart but
        // never says the service had died while the user still wanted tracking.
        if (!LocationForegroundService.isStarted &&
            dbHelper.getSetting(SettingsKeys.TRACKING_ENABLED, "false") == "true"
        ) {
            AppLogger.w(TAG, "Starting a service that died while tracking was on")
        }

        val serviceConfig = ServiceConfig.fromReadableMap(config, dbHelper)
        val serviceIntent = Intent(reactApplicationContext, LocationForegroundService::class.java)
        serviceConfig.toIntent(serviceIntent)

        try {
            reactApplicationContext.startForegroundService(serviceIntent)
            moduleScope.launch(Dispatchers.IO) {
                dbHelper.saveSetting(SettingsKeys.TRACKING_ENABLED, "true")
            }
            promise.resolve(null)
        } catch (e: Exception) {
            AppLogger.e(TAG, "Failed to start service", e)
            promise.reject("START_FAILED", e.message, e)
        }
    }

    @ReactMethod
    fun stopService() {
        AppLogger.d(TAG, "Stopping Service via UI")

        // Before the stop, not after: a liveness check racing an async write would see the user's
        // intent still true with the service already gone, and restart what they just turned off.
        dbHelper.saveSetting(SettingsKeys.TRACKING_ENABLED, "false")
        TrackingWatchdogScheduler.cancel(reactApplicationContext)

        val intent = Intent(reactApplicationContext, LocationForegroundService::class.java)
        reactApplicationContext.stopService(intent)
    }

    @ReactMethod
    fun getStats(promise: Promise) = executeAsync(promise) {
        val stats = dbHelper.getStats()

        Arguments.createMap().apply {
            putInt("queued", stats.queued)
            putInt("sent", stats.sent)
            putInt("total", stats.total)
            putInt("today", stats.today)
            putDouble("databaseSizeMB", dbHelper.getDatabaseSizeMB())
            putDouble("lastSyncTime", SyncState.lastSuccessTime.toDouble())
            putString("lastSyncError", SyncState.lastSyncError)
        }
    }

    @ReactMethod
    fun getTableData(tableName: String, limit: Int, offset: Int, promise: Promise) = 
        executeAsync(promise) {
            val rawData = dbHelper.getTableData(tableName, limit, offset)
            Arguments.createArray().apply {
                rawData.forEach { row -> pushMap(Arguments.makeNativeMap(row)) }
            }
        }

    @ReactMethod
    fun getLocationsByDateRange(startTimestamp: Double, endTimestamp: Double, promise: Promise) =
        executeAsync(promise) {
            Arguments.createArray().apply {
                dbHelper.forEachLocationInRange(startTimestamp.toLong(), endTimestamp.toLong()) { row ->
                    pushMap(Arguments.createMap().apply {
                        for ((key, value) in row) {
                            when (value) {
                                is Number -> putDouble(key, value.toDouble())
                                is String -> putString(key, value)
                                else -> putNull(key)
                            }
                        }
                    })
                }
            }
        }

    @ReactMethod
    fun updateLocationNote(id: Double, note: String?, promise: Promise) = executeAsync(promise) {
        dbHelper.updateLocationNote(id.toLong(), note?.takeIf { it.isNotBlank() })
        true
    }

    @ReactMethod
    fun getDaysWithData(startTimestamp: Double, endTimestamp: Double, promise: Promise) =
        executeAsync(promise) {
            val days = monthScanMutex.withLock {
                dbHelper.getDaysWithData(startTimestamp.toLong(), endTimestamp.toLong())
            }
            Arguments.createArray().apply {
                days.forEach { pushString(it) }
            }
        }

    @ReactMethod
    fun getDaysWithNotes(startTimestamp: Double, endTimestamp: Double, promise: Promise) =
        executeAsync(promise) {
            val days = dbHelper.getDaysWithNotes(startTimestamp.toLong(), endTimestamp.toLong())
            Arguments.createArray().apply {
                days.forEach { pushString(it) }
            }
        }

    @ReactMethod
    fun getDailyStats(startTimestamp: Double, endTimestamp: Double, promise: Promise) =
        executeAsync(promise) {
            val stats = monthScanMutex.withLock {
                dbHelper.getDailyStats(startTimestamp.toLong(), endTimestamp.toLong())
            }
            Arguments.createArray().apply {
                stats.forEach { row -> pushMap(Arguments.makeNativeMap(row)) }
            }
        }

    @ReactMethod
    fun manualFlush(promise: Promise) {
        try {
            startServiceWithAction(LocationForegroundService.ACTION_MANUAL_FLUSH)
            promise.resolve(true)
        } catch (e: Exception) {
            AppLogger.e(TAG, "Manual flush failed", e)
            promise.reject("FLUSH_ERROR", e.message, e)
        }
    }

    @ReactMethod
    fun clearSentHistory(promise: Promise) = executeAsync(promise) {
        deleteThenVacuum { dbHelper.clearSentHistory() }
    }

    @ReactMethod
    fun clearQueue(promise: Promise) = executeAsync(promise) {
        deleteThenVacuum(refresh = true) { dbHelper.clearQueue() }
    }

    @ReactMethod
    fun clearAllLocations(promise: Promise) = executeAsync(promise) {
        deleteThenVacuum(refresh = true) { dbHelper.clearAllLocations() }
    }

    @ReactMethod
    fun deleteOlderThan(days: Int, promise: Promise) = executeAsync(promise) {
        deleteThenVacuum(refresh = true) { dbHelper.deleteOlderThan(days) }
    }

    @ReactMethod
    fun countOlderThan(days: Int, promise: Promise) = executeAsync(promise) {
        val counted = dbHelper.countOlderThan(days)
        Arguments.createMap().apply {
            putInt("total", counted.total)
            putDouble("cutoffSeconds", counted.cutoffSeconds.toDouble())
        }
    }

    @ReactMethod
    fun countUnsentOlderThan(days: Int, promise: Promise) = executeAsync(promise) {
        dbHelper.countUnsentOlderThan(days)
    }

    @ReactMethod
    fun countNotBackedUp(beforeSeconds: Double, promise: Promise) = executeAsync(promise) {
        val kept = dbHelper.countNotBackedUp(beforeSeconds.toLong())
        Arguments.createMap().apply {
            putInt("points", kept.points)
            putInt("days", kept.days)
        }
    }

    @ReactMethod
    fun deleteLocationsInRange(startTs: Double, endTs: Double, promise: Promise) = executeAsync(promise) {
        deleteWithoutVacuum { dbHelper.deleteInRange(startTs.toLong(), endTs.toLong()) }
    }

    @ReactMethod
    fun deleteLocationsInRanges(ranges: ReadableArray, promise: Promise) = executeAsync(promise) {
        val pairs = mutableListOf<Pair<Long, Long>>()
        for (i in 0 until ranges.size()) {
            val r = ranges.getMap(i) ?: continue
            val start = r.getDouble("start").toLong()
            val end = r.getDouble("end").toLong()
            pairs.add(start to end)
        }
        deleteWithoutVacuum { dbHelper.deleteInRanges(pairs) }
    }

    @ReactMethod
    fun deleteLocationsByIds(ids: ReadableArray, promise: Promise) = executeAsync(promise) {
        val locationIds = (0 until ids.size()).map { ids.getDouble(it).toLong() }
        deleteWithoutVacuum { dbHelper.deleteLocations(locationIds) }
    }

    /**
     * Editing a track, not maintaining a database: a point or a trip is a few rows out of millions,
     * and the delete gets repeated. Rewriting the whole file each time holds the one write
     * connection for minutes and stalls the recording service. Compact database is the deliberate
     * rewrite, and its figure is what the user watches move.
     */
    private fun deleteWithoutVacuum(delete: () -> Int): Int {
        val deleted = delete()
        if (deleted > 0) LocationForegroundService.refreshNotification(reactApplicationContext)
        return deleted
    }

    @ReactMethod
    fun addBoundaryOverrides(overrides: ReadableArray, promise: Promise) = executeAsync(promise) {
        val rows = mutableListOf<Triple<Long, Long, Int>>()
        for (i in 0 until overrides.size()) {
            val o = overrides.getMap(i) ?: continue
            val before = o.getDouble("before_timestamp").toLong()
            val after = o.getDouble("after_timestamp").toLong()
            rows.add(Triple(before, after, o.getInt("action")))
        }
        dbHelper.addBoundaryOverrides(rows)
    }

    @ReactMethod
    fun getBoundaryOverrides(promise: Promise) = executeAsync(promise) {
        Arguments.createArray().apply {
            dbHelper.getBoundaryOverrides().forEach { (before, after, action) ->
                pushMap(Arguments.createMap().apply {
                    putDouble("before_timestamp", before.toDouble())
                    putDouble("after_timestamp", after.toDouble())
                    putInt("action", action)
                })
            }
        }
    }

    @ReactMethod
    fun getPlaces(promise: Promise) = executeAsync(promise) { dbHelper.readPlaces() }

    @ReactMethod
    fun savePlaces(expected: String?, next: String, promise: Promise) = executeAsync(promise) {
        dbHelper.replacePlaces(expected, next)
    }

    @ReactMethod
    fun newPlaceId(promise: Promise) = promise.resolve(com.Colota.data.newPlaceId())

    @ReactMethod
    fun vacuumDatabase(promise: Promise) = executeAsync(promise) {
        // Rejecting is what lets the caller say the database was busy. Resolving regardless made a
        // failure look like a rewrite that found nothing to release.
        if (!dbHelper.vacuum()) throw IllegalStateException("The database was busy")
        true
    }

    private fun triggerZoneRecheck() {
        if (!LocationForegroundService.isRunning) return
        try {
            startServiceWithAction(LocationForegroundService.ACTION_RECHECK_ZONE)
        } catch (e: Exception) {
            AppLogger.w(TAG, "Zone recheck skipped: service not running")
        }
    }

    /** Asks the service to re-evaluate pause zones so the geofence change takes effect immediately. */
    private fun afterGeofenceMutation(changed: Boolean) {
        if (!changed) return
        triggerZoneRecheck()
    }

    /** Invalidates the profile cache and asks the service to re-evaluate active profile so the change takes effect immediately. */
    private fun afterProfileMutation(changed: Boolean) {
        if (!changed) return
        profileHelper.invalidateCache()
        triggerProfileRecheck()
    }

    /**
     * For the bulk deletes on Data management only: rare, deliberate, and asked for by someone who
     * just said to remove a large share of the table. delete() runs inline; vacuum is
     * fire-and-forget so callers return immediately.
     */
    private fun deleteThenVacuum(refresh: Boolean = false, delete: () -> Int): Int {
        val deleted = delete()
        if (refresh) LocationForegroundService.refreshNotification(reactApplicationContext)
        // The rewrite runs detached so the delete returns at once, which leaves the file its old
        // size for as long as it takes. The event is how a caller learns the size it read is stale.
        moduleScope.launch(Dispatchers.IO) {
            val ok = dbHelper.vacuum()
            sendDatabaseCompactedEvent(ok)
        }
        return deleted
    }

    @ReactMethod
    fun createGeofence(
        name: String,
        lat: Double,
        lon: Double,
        radius: Double,
        pause: Boolean,
        pauseOnWifi: Boolean,
        pauseOnMotionless: Boolean,
        motionlessTimeoutMinutes: Int,
        heartbeatEnabled: Boolean,
        heartbeatIntervalMinutes: Int,
        promise: Promise
    ) = executeAsync(promise) {
        val id = geofenceHelper.insertGeofence(
            name = name,
            lat = lat,
            lon = lon,
            radius = radius,
            pauseTracking = pause,
            pauseOnWifi = pauseOnWifi,
            pauseOnMotionless = pauseOnMotionless,
            motionlessTimeoutMinutes = motionlessTimeoutMinutes,
            heartbeatEnabled = heartbeatEnabled,
            heartbeatIntervalMinutes = heartbeatIntervalMinutes,
        )
        afterGeofenceMutation(id > 0)
        id
    }

    @ReactMethod
    fun getGeofences(promise: Promise) = executeAsync(promise) {
        geofenceHelper.getGeofencesAsArray()
    }

    @ReactMethod
    fun updateGeofence(
        id: Int,
        name: String?,
        lat: Double?,
        lon: Double?,
        radius: Double?,
        enabled: Boolean?,
        pause: Boolean?,
        pauseOnWifi: Boolean?,
        pauseOnMotionless: Boolean?,
        motionlessTimeoutMinutes: Int?,
        heartbeatEnabled: Boolean?,
        heartbeatIntervalMinutes: Int?,
        promise: Promise
    ) = executeAsync(promise) {
        val changed = geofenceHelper.updateGeofence(
            id = id,
            name = name,
            lat = lat,
            lon = lon,
            radius = radius,
            enabled = enabled,
            pauseTracking = pause,
            pauseOnWifi = pauseOnWifi,
            pauseOnMotionless = pauseOnMotionless,
            motionlessTimeoutMinutes = motionlessTimeoutMinutes,
            heartbeatEnabled = heartbeatEnabled,
            heartbeatIntervalMinutes = heartbeatIntervalMinutes,
        )
        afterGeofenceMutation(changed)
        changed
    }

    @ReactMethod
    fun deleteGeofence(id: Int, promise: Promise) = executeAsync(promise) {
        val changed = geofenceHelper.deleteGeofence(id)
        afterGeofenceMutation(changed)
        changed
    }

    /**
     * Reads the current pause state from persisted settings written by the service
     * on every enter/exit transition. Avoids the location API so opening screens that
     * call this does not trigger Android's location-access indicator.
     */
    @ReactMethod
    fun checkCurrentPauseZone(promise: Promise) = executeAsync(promise) {
        val zoneName = dbHelper.getSetting(SettingsKeys.PAUSE_ZONE_NAME)
        if (zoneName.isNullOrBlank()) return@executeAsync null

        val reason = when {
            dbHelper.getSetting(SettingsKeys.PAUSE_ZONE_WIFI_ACTIVE) == "true" -> "wifi"
            dbHelper.getSetting(SettingsKeys.PAUSE_ZONE_MOTIONLESS_ACTIVE) == "true" -> "motionless"
            else -> null
        }

        Arguments.createMap().apply {
            dbHelper.getSetting(SettingsKeys.PAUSE_ZONE_ID)?.toIntOrNull()?.let { putInt("zoneId", it) }
            putString("zoneName", zoneName)
            putString("pauseReason", reason)
        }
    }

    // ========================================================================
    // TRACKING PROFILES
    // ========================================================================

    @ReactMethod
    fun getProfiles(promise: Promise) = executeAsync(promise) {
        profileHelper.getProfilesAsArray()
    }

    @ReactMethod
    fun createProfile(config: ReadableMap, promise: Promise) = executeAsync(promise) {
        val id = profileHelper.insertProfile(
            name = (config.getString("name") ?: "").trim(),
            intervalMs = config.getDouble("intervalMs").toLong(),
            minUpdateDistance = config.getDouble("minUpdateDistance").toFloat(),
            syncIntervalSeconds = config.getInt("syncIntervalSeconds"),
            priority = config.getInt("priority"),
            conditionType = config.getString("conditionType") ?: ProfileConstants.CONDITION_CHARGING,
            speedThreshold = if (config.hasKey("speedThreshold") && !config.isNull("speedThreshold"))
                config.getDouble("speedThreshold").toFloat() else null,
            wifiSsid = config.getStringOrNull("wifiSsid")?.takeIf { it.isNotBlank() },
            bluetoothAddress = config.bluetoothAddressOrNull(),
            bluetoothName = config.getStringOrNull("bluetoothName")?.takeIf { it.isNotBlank() },
            deactivationDelaySeconds = config.getInt("deactivationDelaySeconds"),
            activationDelaySeconds = config.getInt("activationDelaySeconds"),
            accuracyThreshold = config.accuracyThresholdOrNull(),
        )
        afterProfileMutation(id > 0)
        id
    }

    @ReactMethod
    fun updateProfile(config: ReadableMap, promise: Promise) = executeAsync(promise) {
        val changed = profileHelper.updateProfile(
            id = config.getInt("id"),
            name = config.getStringOrNull("name")?.trim(),
            intervalMs = config.getDoubleOrNull("intervalMs")?.toLong(),
            minUpdateDistance = config.getDoubleOrNull("minUpdateDistance")?.toFloat(),
            syncIntervalSeconds = config.getIntOrNull("syncIntervalSeconds"),
            priority = config.getIntOrNull("priority"),
            conditionType = config.getStringOrNull("conditionType"),
            speedThreshold = if (config.hasKey("speedThreshold") && !config.isNull("speedThreshold"))
                config.getDouble("speedThreshold").toFloat() else null,
            hasSpeedThreshold = config.hasKey("speedThreshold"),
            wifiSsid = config.getStringOrNull("wifiSsid")?.takeIf { it.isNotBlank() },
            hasWifiSsid = config.hasKey("wifiSsid"),
            bluetoothAddress = config.bluetoothAddressOrNull(),
            bluetoothName = config.getStringOrNull("bluetoothName")?.takeIf { it.isNotBlank() },
            hasBluetoothDevice = config.hasKey("bluetoothAddress"),
            deactivationDelaySeconds = config.getIntOrNull("deactivationDelaySeconds"),
            activationDelaySeconds = config.getIntOrNull("activationDelaySeconds"),
            accuracyThreshold = config.accuracyThresholdOrNull(),
            hasAccuracyThreshold = config.hasKey("accuracyThreshold"),
            enabled = config.getBooleanOrNull("enabled"),
        )
        afterProfileMutation(changed)
        changed
    }

    @ReactMethod
    fun deleteProfile(id: Int, promise: Promise) = executeAsync(promise) {
        val changed = profileHelper.deleteProfile(id)
        afterProfileMutation(changed)
        changed
    }

    private fun ReadableMap.accuracyThresholdOrNull(): Float? =
        if (hasKey("accuracyThreshold") && !isNull("accuracyThreshold")) getDouble("accuracyThreshold").toFloat() else null

    /** Uppercase, the form the connection broadcasts report, so the stored address compares directly. */
    private fun ReadableMap.bluetoothAddressOrNull(): String? =
        getStringOrNull("bluetoothAddress")?.trim()?.uppercase()?.takeIf { it.isNotBlank() }

    /** Resolves null while Bluetooth is off, since the paired list reads empty then, and an empty list without the Nearby devices permission. */
    @SuppressLint("MissingPermission")
    @ReactMethod
    fun getBondedBluetoothDevices(promise: Promise) {
        val array = Arguments.createArray()
        try {
            val adapter = (reactApplicationContext.getSystemService(Context.BLUETOOTH_SERVICE) as? BluetoothManager)?.adapter
            if (adapter != null && !adapter.isEnabled) {
                promise.resolve(null)
                return
            }
            adapter?.bondedDevices.orEmpty()
                .map { device ->
                    val alias = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) device.alias else null
                    (alias ?: device.name ?: device.address) to device.address.uppercase()
                }
                .sortedBy { it.first.lowercase() }
                .forEach { (name, address) ->
                    array.pushMap(Arguments.createMap().apply {
                        putString("name", name)
                        putString("address", address)
                    })
                }
        } catch (e: SecurityException) {
            AppLogger.w(TAG, "Reading paired Bluetooth devices denied: ${e.message}")
        }
        promise.resolve(array)
    }

    @ReactMethod
    fun getActiveProfile(promise: Promise) {
        val name = activeProfileName
        if (name == null) {
            promise.resolve(null)
            return
        }
        promise.resolve(Arguments.createMap().apply {
            putString("name", name)
            activeProfileId?.let { putInt("id", it) } ?: putNull("id")
        })
    }

    @ReactMethod
    fun recheckProfiles(promise: Promise) {
        try {
            triggerProfileRecheck()
            promise.resolve(true)
        } catch (e: Exception) {
            AppLogger.e(TAG, "Profile recheck failed", e)
            promise.reject("RECHECK_ERROR", e.message, e)
        }
    }

    private fun triggerProfileRecheck() {
        if (!LocationForegroundService.isRunning) return
        try {
            startServiceWithAction(LocationForegroundService.ACTION_RECHECK_PROFILES)
        } catch (e: Exception) {
            AppLogger.w(TAG, "Profile recheck skipped: service not running")
        }
    }

    @ReactMethod
    fun recheckZoneSettings(promise: Promise) {
        triggerZoneRecheck() 
        promise.resolve(null)
    }

    @ReactMethod
    fun saveSetting(key: String, value: String, promise: Promise) =
        executeAsync(promise) {
            dbHelper.saveSetting(key, value)
            true
        }

    @ReactMethod
    fun getSetting(key: String, default: String?, promise: Promise) = 
        executeAsync(promise) { 
            dbHelper.getSetting(key, default) 
        }

    @ReactMethod
    fun getAllSettings(promise: Promise) = executeAsync(promise) {
        val settingsMap = dbHelper.getAllSettingsOrThrow()
        Arguments.createMap().apply {
            settingsMap.forEach { (k, v) -> putString(k, v) }
        }
    }

    @ReactMethod
    fun isValidEndpointProtocol(endpoint: String, promise: Promise) = executeAsync(promise) {
        UrlSafety.isValidProtocol(endpoint)
    }

    @ReactMethod
    fun isPrivateEndpoint(endpoint: String, promise: Promise) = executeAsync(promise) {
        UrlSafety.isPrivateEndpoint(endpoint)
    }

    @ReactMethod
    fun isNetworkAvailable(promise: Promise) {
        promise.resolve(networkMonitor.isNetworkAvailable())
    }

    @ReactMethod
    fun isUnmeteredConnection(promise: Promise) {
        promise.resolve(networkMonitor.isUnmeteredConnection())
    }

    @ReactMethod
    fun getCurrentSsid(promise: Promise) {
        networkMonitor.readSsidOnce { promise.resolve(it) }
    }

    @ReactMethod
    fun getAvailableStorageMB(promise: Promise) {
        try {
            val stat = StatFs(Environment.getDataDirectory().path)
            val availableBytes = stat.availableBlocksLong * stat.blockSizeLong
            promise.resolve((availableBytes / (1024 * 1024)).toDouble())
        } catch (e: Exception) {
            AppLogger.e("LocationServiceModule", "getAvailableStorageMB failed", e)
            promise.resolve(-1.0)
        }
    }

    @ReactMethod
    fun getMostRecentLocation(promise: Promise) = executeAsync(promise) {
        dbHelper.getRawMostRecentLocation()?.let { data ->
            Arguments.makeNativeMap(data)
        }
    }

    @ReactMethod
    fun isIgnoringBatteryOptimizations(promise: Promise) {
        promise.resolve(deviceInfo.isIgnoringBatteryOptimizations())
    }

    @ReactMethod
    fun isBatteryCritical(promise: Promise) {
        promise.resolve(deviceInfo.isBatteryCritical())
    }

    @ReactMethod
    fun isLocationEnabled(promise: Promise) {
        promise.resolve(deviceInfo.isLocationEnabled())
    }

    /** Whether a started service instance is alive. TRACKING_ENABLED is the user's intent, not this. */
    @ReactMethod
    fun isServiceRunning(promise: Promise) {
        promise.resolve(LocationForegroundService.isStarted)
    }

    @ReactMethod
    fun openLocationSettings(promise: Promise) {
        promise.resolve(deviceInfo.openLocationSettings())
    }

    @ReactMethod
    fun requestIgnoreBatteryOptimizations(promise: Promise) {
        try {
            val result = deviceInfo.requestIgnoreBatteryOptimizations()
            promise.resolve(result)
        } catch (e: Exception) {
            promise.reject("ERROR", e.message, e)
        }
    }

    private fun startServiceWithAction(action: String) {
        try {
            val intent = Intent(reactApplicationContext, LocationForegroundService::class.java).apply {
                this.action = action
            }
            
            reactApplicationContext.startForegroundService(intent)
        } catch (e: Exception) {
            AppLogger.e(TAG, "Failed to start service with action: $action", e)
            throw e
        }
    }

    @ReactMethod
    fun getDeviceInfo(promise: Promise) {
        try {
            promise.resolve(deviceInfo.getDeviceInfo())
        } catch (e: Exception) {
            promise.reject("DEVICE_INFO_ERROR", e.message)
        }
    }

    @ReactMethod
    fun writeFile(fileName: String, content: String, promise: Promise) = 
        executeAsync(promise) { fileOps.writeFile(fileName, content) }


    @ReactMethod
    fun shareFile(filePath: String, mimeType: String, title: String, promise: Promise) = 
        executeAsync(promise) { fileOps.shareFile(filePath, mimeType, title) }

    
    @ReactMethod
    fun copyToClipboard(text: String, label: String, promise: Promise) {
        moduleScope.launch {
            try {
                withContext(Dispatchers.Main) { fileOps.copyToClipboard(text, label) }
                promise.resolve(null)
            } catch (e: Exception) {
                promise.reject("CLIPBOARD_ERROR", e.message, e)
            }
        }
    }

    @ReactMethod
    fun deleteFile(filePath: String, promise: Promise) =
        executeAsync(promise) { fileOps.deleteFile(filePath) }

    @ReactMethod
    fun getCacheDirectory(promise: Promise) =
        executeAsync(promise) { fileOps.getCacheDirectory() }

    @ReactMethod
    fun getAllAuthConfig(promise: Promise) = executeAsync(promise) {
        Arguments.createMap().apply {
            putString("authType", secureStorage.getString(SecureStorageHelper.KEY_AUTH_TYPE, "none"))
            putString("username", secureStorage.getString(SecureStorageHelper.KEY_USERNAME, ""))
            putString("password", secureStorage.getString(SecureStorageHelper.KEY_PASSWORD, ""))
            putString("bearerToken", secureStorage.getString(SecureStorageHelper.KEY_BEARER_TOKEN, ""))
            putString("customHeaders", secureStorage.getString(SecureStorageHelper.KEY_CUSTOM_HEADERS, "{}"))
        }
    }

    @ReactMethod
    fun saveAuthConfig(config: ReadableMap, promise: Promise) = executeAsync(promise) {
        AUTH_CONFIG_KEYS.forEach { (jsKey, storageKey) ->
            config.getString(jsKey)?.let { secureStorage.putString(storageKey, it) }
        }
        true
    }

    @ReactMethod
    fun getAuthHeaders(promise: Promise) = executeAsync(promise) {
        val headers = secureStorage.getAuthHeaders()
        Arguments.createMap().apply {
            headers.forEach { (k, v) -> putString(k, v) }
        }
    }

    @ReactMethod
    fun getNativeLogs(promise: Promise) = executeAsync(promise) {
        if (AppFileLogger.isEnabled()) {
            Arguments.createArray().apply {
                AppFileLogger.getRecentEntries().forEach { pushString(it) }
            }
        } else {
            val process = Runtime.getRuntime().exec(arrayOf("/system/bin/logcat", "-d", "-v", "threadtime"))
            try {
                val lines = process.inputStream.bufferedReader().readLines()
                process.waitFor(10, java.util.concurrent.TimeUnit.SECONDS)
                Arguments.createArray().apply {
                    lines.filter { "Colota." in it }.forEach { pushString(it) }
                }
            } finally {
                process.destroy()
            }
        }
    }

    @ReactMethod
    fun setFileLoggingEnabled(enabled: Boolean, promise: Promise) = executeAsync(promise) {
        val was = AppFileLogger.isEnabled()
        dbHelper.saveSetting("debugFileLoggingEnabled", if (enabled) "true" else "false")
        // The arming edge only: a re-enable that was already on must not reset the window.
        if (enabled && !was) {
            dbHelper.saveSetting(SETTING_LOG_STARTED_AT, System.currentTimeMillis().toString())
        }
        if (!enabled) dbHelper.saveSetting(SETTING_LOG_STARTED_AT, "")
        AppFileLogger.setEnabled(enabled)
        null
    }

    @ReactMethod
    fun clearFileLog(promise: Promise) = executeAsync(promise) {
        AppFileLogger.clear()
        CrashReport.clear()
        // The window described bytes that no longer exist.
        dbHelper.saveSetting(
            SETTING_LOG_STARTED_AT,
            if (AppFileLogger.isEnabled()) System.currentTimeMillis().toString() else ""
        )
        null
    }

    @ReactMethod
    fun getFileLogSize(promise: Promise) = executeAsync(promise) {
        AppFileLogger.currentSizeBytes().toDouble()
    }

    /** Epoch milliseconds of the saved crash, 0 without one. */
    @ReactMethod
    fun getLastCrashTime(promise: Promise) = executeAsync(promise) {
        CrashReport.savedAt().toDouble()
    }

    @ReactMethod
    fun exportFileLogToUri(
        treeUriString: String,
        header: String,
        appLog: String,
        promise: Promise,
    ) = executeAsync(promise) {
        AppFileLogger.flushNow()
        // Oldest segment first so the exported file reads chronologically.
        val sources = AppFileLogger.logFiles()
        val crash = CrashReport.file()
        if (sources.isEmpty() && crash == null) return@executeAsync null

        val treeUri = android.net.Uri.parse(treeUriString)
        val tree = androidx.documentfile.provider.DocumentFile.fromTreeUri(reactApplicationContext, treeUri)
            ?: throw Exception("Invalid tree URI")

        val timestamp = java.text.SimpleDateFormat("yyyyMMdd-HHmmss", java.util.Locale.US)
            .format(java.util.Date())
        val fileName = "colota-log-$timestamp.txt"
        val doc = tree.createFile("text/plain", fileName)
            ?: throw Exception("Could not create document in selected directory")

        reactApplicationContext.contentResolver.openOutputStream(doc.uri)?.use { output ->
            output.write(header.toByteArray())
            output.bufferedWriter().let { writer ->
                crash?.let { writer.appendLine().append(it.readText()).appendLine() }
                // Without a recording, the app log only covers the session after the crash.
                if (sources.isNotEmpty()) LogExportMerger.merge(sources, appLog, writer)
                writer.flush()
            }
        } ?: throw Exception("Could not open output stream")

        doc.uri.toString()
    }


    // =========================================================================
    // AUTO-EXPORT
    // =========================================================================

    @ReactMethod
    fun pickExportDirectory(promise: Promise) {
        val activity = reactApplicationContext.currentActivity
        if (activity == null) {
            promise.reject("E_NO_ACTIVITY", "No current activity")
            return
        }
        if (!safPickerPromise.compareAndSet(null, promise)) {
            promise.reject("E_PICKER_BUSY", "A picker is already open")
            return
        }
        val intent = Intent(Intent.ACTION_OPEN_DOCUMENT_TREE).apply {
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION)
            addFlags(Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION)
        }
        try {
            activity.startActivityForResult(intent, SAF_PICKER_REQUEST)
        } catch (e: Exception) {
            safPickerPromise.compareAndSet(promise, null)
            promise.reject("E_PICKER_LAUNCH", e.message ?: "Failed to launch picker", e)
        }
    }

    @ReactMethod
    fun scheduleAutoExport(promise: Promise) = executeAsync(promise) {
        // Validate that the export directory URI is still accessible
        val config = AutoExportConfig.from(dbHelper)
        if (config.uri != null) {
            val uri = android.net.Uri.parse(config.uri)
            val hasPermission = reactApplicationContext.contentResolver.persistedUriPermissions.any {
                it.uri == uri && it.isReadPermission && it.isWritePermission
            }
            if (!hasPermission) {
                config.saveEnabled(dbHelper, false)
                config.savePermissionLost(dbHelper, true)
                throw Exception("Export directory permission lost. Please re-select the directory.")
            }
        }
        // Anchors isExportDue so the first fire waits for the next configured time.
        config.saveEnabledAt(dbHelper, System.currentTimeMillis() / 1000)
        AutoExportScheduler.scheduleNext(reactApplicationContext)
        true
    }

    @ReactMethod
    fun runAutoExportNow(promise: Promise) = executeAsync(promise) {
        AutoExportScheduler.runNow(reactApplicationContext)
        true
    }

    @ReactMethod
    fun rescheduleAutoExport(promise: Promise) = executeAsync(promise) {
        AutoExportScheduler.scheduleNext(reactApplicationContext)
        true
    }

    @ReactMethod
    fun cancelAutoExport(promise: Promise) = executeAsync(promise) {
        AutoExportScheduler.cancel(reactApplicationContext)
        AutoExportConfig.from(dbHelper).saveEnabledAt(dbHelper, 0L)
        true
    }

    @ReactMethod
    fun getAutoExportStatus(promise: Promise) = executeAsync(promise) {
        val config = AutoExportConfig.from(dbHelper)
        val fileCount = if (config.uri != null) countExportFiles(config) else 0

        Arguments.createMap().apply {
            putBoolean("enabled", config.enabled)
            putBoolean("running", AutoExportWorker.isRunning)
            putString("format", config.format)
            putString("interval", config.interval)
            putString("uri", config.uri)
            putString("mode", config.mode)
            putDouble("lastExportTimestamp", config.lastExportTimestamp.toDouble())
            putDouble("nextExportTimestamp", config.nextExportTimestamp().toDouble())
            putInt("fileCount", fileCount)
            putInt("retentionCount", config.retentionCount)
            putString("lastFileName", config.lastFileName)
            putInt("lastRowCount", config.lastRowCount)
            putString("lastError", config.lastError)
            putString("timeOfDay", config.timeOfDay)
            putInt("weeklyDow", config.weeklyDow)
            putInt("monthlyDom", config.monthlyDom)
            putString("filenameTemplate", config.filenameTemplate)
            putString("deviceModel", android.os.Build.MODEL)
        }
    }

    @ReactMethod
    fun exportToFile(format: String, promise: Promise) = executeAsync(promise) {
        val ext = ExportConverters.extensionFor(format)
        val tempFile = java.io.File(reactApplicationContext.cacheDir, "manual_export_${ExportFilenames.exportFilenameStamp()}$ext")

        val totalRows = ExportConverters.exportToFile(dbHelper, format, tempFile)

        if (totalRows == 0) {
            tempFile.delete()
            null
        } else {
            Arguments.createMap().apply {
                putString("filePath", tempFile.absolutePath)
                putString("mimeType", ExportConverters.mimeTypeFor(format))
                putInt("rowCount", totalRows)
            }
        }
    }

    /**
     * Exports the given trips (each a `{index, color, startTs, endTs}`) as a
     * trip-segmented file written to cache. Rows are queried per trip by range.
     * Returns the file path (same contract as `writeFile`).
     */
    @ReactMethod
    fun exportTripsToFile(trips: ReadableArray, format: String, fileName: String, promise: Promise) = executeAsync(promise) {
        val tripExports = ArrayList<TripExport>(trips.size())
        for (i in 0 until trips.size()) {
            val t = trips.getMap(i) ?: continue
            val rows = dbHelper.getLocationsByDateRange(t.getDouble("startTs").toLong(), t.getDouble("endTs").toLong())
            tripExports.add(TripExport(t.getInt("index"), t.getString("color") ?: "#3B82F6", rows))
        }
        fileOps.writeFile(fileName, TripConverters.convertTrips(format, tripExports))
    }

    @ReactMethod
    fun getExportFiles(promise: Promise) = executeAsync(promise) {
        val config = AutoExportConfig.from(dbHelper)
        if (config.uri == null) {
            Arguments.createArray()
        } else {
            val dirUri = android.net.Uri.parse(config.uri)
            val dir = androidx.documentfile.provider.DocumentFile.fromTreeUri(reactApplicationContext, dirUri)
            val matchers = ExportFilenames.exportFileMatchers(config.filenameTemplate, android.os.Build.MODEL)
            // Every DocumentFile getter is a separate query, so read each file once up front
            // rather than once per sort comparison. Ordering uses the stamp in the name, since a
            // device prefix would break plain name order.
            val files = dir?.listFiles()
                ?.mapNotNull { file ->
                    val name = file.name.orEmpty()
                    if (matchers.none { it.matches(name) }) null
                    else ExportFileInfo(name, file.length(), file.lastModified(), file.uri.toString())
                }
                ?.sortedWith(
                    compareByDescending<ExportFileInfo> { ExportFilenames.stampOf(it.name, matchers) }
                        .thenByDescending { it.lastModified }
                        .thenByDescending { it.name }
                )
                ?: emptyList()

            Arguments.createArray().apply {
                for (file in files) {
                    pushMap(Arguments.createMap().apply {
                        putString("name", file.name)
                        putDouble("size", file.size.toDouble())
                        putDouble("lastModified", (file.lastModified / 1000).toDouble())
                        putString("uri", file.uri)
                    })
                }
            }
        }
    }

    @ReactMethod
    fun shareExportFile(fileUri: String, mimeType: String, promise: Promise) {
        try {
            val uri = android.net.Uri.parse(fileUri)
            val intent = Intent(Intent.ACTION_SEND).apply {
                type = mimeType
                putExtra(Intent.EXTRA_STREAM, uri)
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            }
            val chooser = Intent.createChooser(intent, "Share Export")
            chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            reactApplicationContext.startActivity(chooser)
            promise.resolve(true)
        } catch (e: Exception) {
            AppLogger.e(TAG, "Failed to share export file", e)
            promise.reject("SHARE_ERROR", e.message, e)
        }
    }

    private data class ExportFileInfo(val name: String, val size: Long, val lastModified: Long, val uri: String)

    private fun countExportFiles(config: AutoExportConfig): Int {
        return try {
            val dirUri = android.net.Uri.parse(config.uri)
            val dir = androidx.documentfile.provider.DocumentFile.fromTreeUri(reactApplicationContext, dirUri)
            val matchers = ExportFilenames.exportFileMatchers(config.filenameTemplate, android.os.Build.MODEL)
            dir?.listFiles()?.count { file ->
                matchers.any { it.matches(file.name.orEmpty()) }
            } ?: 0
        } catch (e: Exception) {
            AppLogger.w(TAG, "Could not count export files: ${e.message}")
            0
        }
    }
}

