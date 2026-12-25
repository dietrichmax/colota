/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

package com.Colota.data

import android.content.ContentValues
import android.database.Cursor
import android.database.DatabaseUtils
import com.Colota.data.ColotaTables.BACKED_UP
import com.Colota.util.AppLogger
import android.content.Context
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper
import android.os.Build
import java.time.LocalDate
import java.time.ZoneId
import org.json.JSONObject

/**
 * SQLite database helper for Colota location tracking.
 *
 * SECURITY NOTE: The database is NOT encrypted. Location history (coordinates,
 * timestamps, battery) is stored in plaintext. This is a known limitation —
 * an attacker with physical device access or root could read the data.
 * Migrating to SQLCipher would address this but adds APK size (~3 MB) and
 * a performance cost. Auth credentials are stored separately in
 * EncryptedSharedPreferences (see SecureStorageHelper).
 */
class DatabaseHelper private constructor(context: Context) :
    SQLiteOpenHelper(context, DATABASE_NAME, null, DATABASE_VERSION) {

    companion object {
        const val DATABASE_NAME = "Colota.db"
        const val DATABASE_VERSION = 12

        const val TABLE_LOCATIONS = "locations"
        const val TABLE_QUEUE = "queue"
        const val TABLE_SETTINGS = "settings"
        const val TABLE_GEOFENCES = "geofences"
        const val TABLE_PROFILES = "tracking_profiles"
        const val TABLE_BOUNDARY_OVERRIDES = "trip_boundary_overrides"
        const val TABLE_TRANSITIONS = "transitions"

        const val BOUNDARY_ACTION_MERGE = 0
        const val BOUNDARY_ACTION_SPLIT = 1
        private val DEFAULT_FIELD_MAP = mapOf(
            "lat" to "lat", "lon" to "lon", "acc" to "acc",
            "alt" to "alt", "vel" to "vel", "batt" to "batt",
            "bs" to "bs", "tst" to "tst", "bear" to "bear"
        )

        private const val TAG = "LocationDB"

        private const val CREATE_PROFILES_TABLE = """
            CREATE TABLE IF NOT EXISTS $TABLE_PROFILES (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL,
                interval_ms INTEGER NOT NULL,
                min_update_distance REAL NOT NULL,
                sync_interval_seconds INTEGER NOT NULL,
                priority INTEGER NOT NULL DEFAULT 0,
                condition_type TEXT NOT NULL,
                speed_threshold REAL,
                wifi_ssid TEXT,
                bluetooth_address TEXT,
                bluetooth_name TEXT,
                deactivation_delay_seconds INTEGER NOT NULL DEFAULT 30,
                activation_delay_seconds INTEGER NOT NULL DEFAULT 0,
                accuracy_threshold REAL,
                enabled INTEGER NOT NULL DEFAULT 1,
                created_at INTEGER NOT NULL
            )
        """
        internal const val CREATE_PROFILES_INDEX =
            "CREATE INDEX IF NOT EXISTS idx_profiles_enabled ON $TABLE_PROFILES(enabled, priority DESC)"

        // Keyed by the timestamp pair either side of a boundary rather than by row id, so deleting
        // a location leaves the override harmless instead of dangling.
        internal const val CREATE_BOUNDARY_OVERRIDES_TABLE = """
            CREATE TABLE IF NOT EXISTS $TABLE_BOUNDARY_OVERRIDES (
                before_timestamp INTEGER NOT NULL,
                after_timestamp INTEGER NOT NULL,
                action INTEGER NOT NULL,
                created_at INTEGER NOT NULL,
                PRIMARY KEY (before_timestamp, after_timestamp)
            )
        """

        // Apart from the queue: an event belongs to no location row
        internal const val CREATE_TRANSITIONS_TABLE = """
            CREATE TABLE IF NOT EXISTS $TABLE_TRANSITIONS (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                payload TEXT NOT NULL
            )
        """

        @Volatile
        private var INSTANCE: DatabaseHelper? = null

        // Set true while a restore is replacing the DB; JS-bridge writers must short-circuit
        // so a write doesn't race the file swap. Cleared by BackupServiceModule in its finally.
        @Volatile
        private var restoreInProgress: Boolean = false

        @JvmStatic
        fun setRestoreInProgress(value: Boolean) {
            restoreInProgress = value
        }

        /** How often a restore replaced the database in this process, so a reader can tell its rows are gone. */
        @Volatile
        var replacements = 0
            private set

        @JvmStatic
        fun replaceLiveDatabase(context: Context, newDb: java.io.File) {
            synchronized(this) {
                replacements++
                INSTANCE?.close()
                INSTANCE = null
                DatabaseFileSwap.replace(context.applicationContext.getDatabasePath(DATABASE_NAME), newDb)
            }
        }

        @JvmStatic
        fun getInstance(context: Context): DatabaseHelper {
            return INSTANCE ?: synchronized(this) {
                INSTANCE ?: DatabaseHelper(context.applicationContext).also {
                    INSTANCE = it
                }
            }
        }
    }

    override fun onCreate(db: SQLiteDatabase) {
        AppLogger.i(TAG, "Creating database v$DATABASE_VERSION")
        db.execSQL("""
            CREATE TABLE $TABLE_LOCATIONS (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                latitude REAL NOT NULL,
                longitude REAL NOT NULL,
                accuracy INTEGER,
                altitude INTEGER,
                speed INTEGER,
                bearing REAL,
                battery INTEGER,
                battery_status INTEGER,
                timestamp INTEGER NOT NULL,
                endpoint TEXT,
                sent INTEGER NOT NULL DEFAULT 0,
                note TEXT,
                created_at INTEGER NOT NULL,
                time_zone TEXT
            )
        """)

        db.execSQL("""
            CREATE TABLE $TABLE_QUEUE (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                location_id INTEGER NOT NULL,
                payload TEXT NOT NULL,
                retry_count INTEGER DEFAULT 0,
                last_error TEXT,
                created_at INTEGER NOT NULL,
                FOREIGN KEY (location_id) REFERENCES $TABLE_LOCATIONS(id) ON DELETE CASCADE
            )
        """)

        db.execSQL("""
            CREATE TABLE $TABLE_SETTINGS (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
            )
        """)

        db.execSQL("""
            CREATE TABLE $TABLE_GEOFENCES (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL,
                latitude REAL NOT NULL,
                longitude REAL NOT NULL,
                radius REAL NOT NULL,
                enabled INTEGER DEFAULT 1,
                pause_tracking INTEGER DEFAULT 1,
                pause_on_wifi INTEGER DEFAULT 0,
                pause_on_motionless INTEGER DEFAULT 0,
                motionless_timeout_minutes INTEGER DEFAULT 10,
                heartbeat_enabled INTEGER DEFAULT 0,
                heartbeat_interval_minutes INTEGER DEFAULT 15,
                notify_enter INTEGER DEFAULT 0,
                notify_exit INTEGER DEFAULT 0,
                created_at INTEGER NOT NULL
            )
        """)

        db.execSQL(CREATE_PROFILES_TABLE)
        db.execSQL(CREATE_BOUNDARY_OVERRIDES_TABLE)
        db.execSQL(CREATE_TRANSITIONS_TABLE)
        db.execSQL(CREATE_PLACES_TABLE)
        ColotaTables.create(db)

        db.execSQL("CREATE INDEX idx_queue_created ON $TABLE_QUEUE(created_at)")
        db.execSQL("CREATE INDEX idx_queue_location ON $TABLE_QUEUE(location_id)")
        db.execSQL("CREATE INDEX idx_locations_timestamp ON $TABLE_LOCATIONS(timestamp DESC)")
        db.execSQL("CREATE INDEX idx_locations_created ON $TABLE_LOCATIONS(created_at DESC)")
        db.execSQL("CREATE INDEX idx_geofences_enabled ON $TABLE_GEOFENCES(enabled, pause_tracking)")
        db.execSQL(CREATE_PROFILES_INDEX)
        db.execSQL("CREATE INDEX idx_queue_retry ON $TABLE_QUEUE(retry_count)")

        prepopulateSettings(db)
    }

    private fun prepopulateSettings(db: SQLiteDatabase) {
        val fieldMapJson = JSONObject(DEFAULT_FIELD_MAP).toString()
        val defaults = mapOf(
            "interval" to "5000",
            "endpoint" to "",
            "minUpdateDistance" to "0",
            "fieldMap" to fieldMapJson,
            "syncInterval" to "0",
            "accuracyThreshold" to "50.0",
            "filterInaccurateLocations" to "false",
            "accuracyMode" to "high",
            "retryInterval" to "30",
            "isOfflineMode" to "false",
            "syncCondition" to "any",
            "syncSsid" to "",
            "customFields" to "[]",
            "hasCompletedSetup" to "false",
            SettingsKeys.TRACKING_ENABLED to "false",
            "apiTemplate" to "custom",
            "syncPreset" to "instant",
            "httpMethod" to "POST",
            "dawarichMode" to "single",
            "overlandBatchSize" to "50",
            "sendInRegions" to "false",
            "sendTransitions" to "false"
        )

        db.beginTransaction()
        try {
            defaults.forEach { (key, value) ->
                val values = ContentValues().apply {
                    put("key", key)
                    put("value", value)
                }
                db.insertWithOnConflict(TABLE_SETTINGS, null, values, SQLiteDatabase.CONFLICT_IGNORE)
            }
            db.setTransactionSuccessful()
        } catch (e: Exception) {
            AppLogger.e(TAG, "Error prepopulating settings", e)
        } finally {
            db.endTransaction()
        }
    }

    override fun onConfigure(db: SQLiteDatabase) {
        super.onConfigure(db)
        db.enableWriteAheadLogging() // allows concurrent reads during writes
        db.rawQuery("PRAGMA busy_timeout = 5000", null).use { it.moveToFirst() }
    }

    override fun onUpgrade(db: SQLiteDatabase, oldVersion: Int, newVersion: Int) {
        DatabaseMigrations.migrate(db, oldVersion, newVersion)
    }

    override fun onOpen(db: SQLiteDatabase) {
        super.onOpen(db)
        if (!db.isReadOnly) {
            db.execSQL("PRAGMA synchronous = NORMAL") // faster writes, safe with WAL
            db.execSQL("PRAGMA foreign_keys = ON")
            ColotaTables.repair(db)
        }
    }


    // Writers that race the restore swap can land on the orphaned (pre-rename) inode and lose data.
    internal fun requireNotRestoring() {
        if (restoreInProgress) {
            throw IllegalStateException("Database is being restored; try again in a moment")
        }
    }

    // Single-transaction bulk insert for imports. Rows go in with sent=1 (skip the queue)
    // by default; pass non-null payloads to also enqueue them with sent=0.
    fun bulkInsertImportedLocations(
        rows: List<com.Colota.importer.ImportRow>,
        payloads: List<String>? = null,
    ): Int {
        requireNotRestoring()
        if (rows.isEmpty()) return 0
        require(payloads == null || payloads.size == rows.size) {
            "payloads length (${payloads?.size}) must match rows length (${rows.size})"
        }
        val db = writableDatabase
        val locationSql = """
            INSERT INTO $TABLE_LOCATIONS
            (latitude, longitude, accuracy, altitude, speed, bearing, battery, battery_status, note, timestamp, sent, created_at, time_zone)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """.trimIndent()
        val queueSql = """
            INSERT INTO $TABLE_QUEUE
            (location_id, payload, retry_count, created_at)
            VALUES (?, ?, 0, ?)
        """.trimIndent()
        val sentFlag: Long = if (payloads == null) 1L else 0L
        val nowSec = System.currentTimeMillis() / 1000
        val timeZone = ZoneId.systemDefault().id
        var inserted = 0
        db.beginTransaction()
        try {
            val locationStmt = db.compileStatement(locationSql)
            val queueStmt = if (payloads != null) db.compileStatement(queueSql) else null
            try {
                for ((i, row) in rows.withIndex()) {
                    locationStmt.clearBindings()
                    locationStmt.bindDouble(1, row.latitude)
                    locationStmt.bindDouble(2, row.longitude)
                    if (row.accuracy != null) locationStmt.bindLong(3, row.accuracy.toLong()) else locationStmt.bindNull(3)
                    if (row.altitude != null) locationStmt.bindLong(4, row.altitude.toLong()) else locationStmt.bindNull(4)
                    if (row.speed != null) locationStmt.bindLong(5, row.speed.toLong()) else locationStmt.bindNull(5)
                    if (row.bearing != null) locationStmt.bindDouble(6, row.bearing) else locationStmt.bindNull(6)
                    if (row.battery != null) locationStmt.bindLong(7, row.battery.toLong()) else locationStmt.bindNull(7)
                    if (row.batteryStatus != null) locationStmt.bindLong(8, row.batteryStatus.toLong()) else locationStmt.bindNull(8)
                    if (row.note != null) locationStmt.bindString(9, row.note) else locationStmt.bindNull(9)
                    locationStmt.bindLong(10, row.timestamp)
                    locationStmt.bindLong(11, sentFlag)
                    locationStmt.bindLong(12, nowSec)
                    locationStmt.bindString(13, row.zone ?: timeZone)
                    val locationId = locationStmt.executeInsert()
                    if (locationId == -1L) continue
                    inserted++
                    if (queueStmt != null && payloads != null) {
                        queueStmt.clearBindings()
                        queueStmt.bindLong(1, locationId)
                        queueStmt.bindString(2, payloads[i])
                        queueStmt.bindLong(3, nowSec)
                        queueStmt.executeInsert()
                    }
                }
            } finally {
                locationStmt.close()
                queueStmt?.close()
            }
            db.setTransactionSuccessful()
        } finally {
            db.endTransaction()
        }
        return inserted
    }

    // Paged like getDailyStats: one cursor over millions of rows runs the query again from its first row for each CursorWindow.
    fun forEachLocationKeyInRange(
        startTs: Long,
        endTs: Long,
        rowsPerQuery: Int = 5_000,
        consumer: (Long, Double, Double) -> Unit,
    ) {
        var lastTs = startTs
        var lastId = -1L
        do {
            var rows = 0
            readableDatabase.rawQuery(
                "SELECT timestamp, latitude, longitude, id FROM $TABLE_LOCATIONS " +
                    "WHERE timestamp >= ? AND timestamp <= ? AND (timestamp > ? OR id > ?) " +
                    "ORDER BY timestamp, id LIMIT $rowsPerQuery",
                arrayOf(lastTs.toString(), endTs.toString(), lastTs.toString(), lastId.toString()),
            ).use { cursor ->
                while (cursor.moveToNext()) {
                    rows++
                    lastTs = cursor.getLong(0)
                    lastId = cursor.getLong(3)
                    consumer(lastTs, cursor.getDouble(1), cursor.getDouble(2))
                }
            }
        } while (rows == rowsPerQuery)
    }

    fun saveLocation(
        latitude: Double,
        longitude: Double,
        accuracy: Double? = null,
        altitude: Int? = null,
        speed: Double? = null,
        bearing: Double? = null,
        battery: Int? = null,
        battery_status: Int? = null,
        timestamp: Long,
        endpoint: String? = null
    ): Long {
        requireNotRestoring()
        val values = ContentValues().apply {
            put("latitude", latitude)
            put("longitude", longitude)
            put("accuracy", accuracy)
            put("altitude", altitude)
            put("speed", speed)
            put("bearing", bearing)
            put("battery", battery)
            put("battery_status", battery_status)
            put("timestamp", timestamp)
            put("endpoint", endpoint)
            put("created_at", System.currentTimeMillis() / 1000)
            put("time_zone", ZoneId.systemDefault().id)
        }
        return writableDatabase.insert(TABLE_LOCATIONS, null, values)
    }

    /** Returns the most recent location (all locations live in the locations table). */
    fun getRawMostRecentLocation(): Map<String, Any?>? {
        val query = """
            SELECT latitude, longitude, accuracy, timestamp
            FROM $TABLE_LOCATIONS ORDER BY timestamp DESC LIMIT 1
        """.trimIndent()

        return try {
            readableDatabase.rawQuery(query, null).use { cursor ->
                if (cursor.moveToFirst()) {
                    mapOf(
                        "latitude" to cursor.getDouble(0),
                        "longitude" to cursor.getDouble(1),
                        "accuracy" to cursor.getDouble(2),
                        "timestamp" to cursor.getLong(3)
                    )
                } else {
                    null
                }
            }
        } catch (e: Exception) {
            AppLogger.e(TAG, "Query failed", e)
            null
        }
    }

    private val ALLOWED_TABLES = setOf(TABLE_LOCATIONS, TABLE_QUEUE, TABLE_SETTINGS, TABLE_GEOFENCES, TABLE_PROFILES)

    private inline fun Cursor.forEachRow(onRow: (Map<String, Any?>) -> Unit) {
        val columns = columnNames
        while (moveToNext()) {
            onRow(buildMap {
                for (col in columns) {
                    val idx = getColumnIndex(col)
                    if (idx != -1) {
                        put(col, when (getType(idx)) {
                            Cursor.FIELD_TYPE_INTEGER -> getLong(idx)
                            Cursor.FIELD_TYPE_FLOAT -> getDouble(idx).takeIf { it.isFinite() }
                            Cursor.FIELD_TYPE_STRING -> getString(idx)
                            else -> null
                        })
                    }
                }
            })
        }
    }

    private fun Cursor.toMapList(): List<Map<String, Any?>> = buildList { forEachRow(::add) }

    fun getTableData(tableName: String, limit: Int, offset: Int): List<Map<String, Any?>> {
        require(tableName in ALLOWED_TABLES) { "Invalid table name: $tableName" }

        val orderBy = when(tableName) {
            TABLE_LOCATIONS -> "timestamp DESC"
            TABLE_QUEUE -> "created_at DESC"
            TABLE_GEOFENCES -> "created_at DESC"
            else -> "ROWID DESC"
        }

        return try {
            readableDatabase.query(
                tableName, null, null, null, null, null,
                orderBy, "$limit OFFSET $offset"
            ).use { it.toMapList() }
        } catch (e: Exception) {
            AppLogger.e(TAG, "Error reading table $tableName", e)
            emptyList()
        }
    }

    /**
     * One page of an export in chronological order: the rows after [last], or the first ones without it.
     * Throws on a read failure so an export never ends as complete with rows missing.
     */
    fun getLocationsPage(
        limit: Int,
        last: Map<String, Any?>?,
        startTimestamp: Long = Long.MIN_VALUE,
        endTimestamp: Long = Long.MAX_VALUE
    ): List<Map<String, Any?>> {
        val lastTimestamp = last?.get("timestamp") as Long? ?: startTimestamp
        val lastId = last?.get("id") as Long? ?: Long.MIN_VALUE
        return readableDatabase.query(
            TABLE_LOCATIONS, null,
            "timestamp >= ? AND timestamp <= ? AND (timestamp > ? OR id > ?)",
            arrayOf("$lastTimestamp", "$endTimestamp", "$lastTimestamp", "$lastId"),
            null, null,
            "timestamp ASC, id ASC", "$limit"
        ).use { it.toMapList() }
    }

    /**
     * Retrieves locations within a date range, ordered chronologically.
     * Used for the trip export. Throws on a read failure.
     *
     * @param startTimestamp Start of range (Unix seconds, inclusive)
     * @param endTimestamp End of range (Unix seconds, inclusive)
     * @return Locations ordered by timestamp ASC
     */
    fun getLocationsByDateRange(
        startTimestamp: Long,
        endTimestamp: Long
    ): List<Map<String, Any?>> =
        readableDatabase.query(
            TABLE_LOCATIONS, null,
            "timestamp >= ? AND timestamp <= ?",
            arrayOf(startTimestamp.toString(), endTimestamp.toString()),
            null, null,
            "timestamp ASC, id ASC"
        ).use { it.toMapList() }

    private val SCREEN_LOCATION_COLUMNS = arrayOf(
        "id", "latitude", "longitude", "accuracy", "altitude", "speed", "bearing",
        "battery", "battery_status", "timestamp", "sent", "note"
    )

    /** One row at a time: a dense day held as a list is tens of MB on the Java heap. */
    fun forEachLocationInRange(startTimestamp: Long, endTimestamp: Long, onRow: (Map<String, Any?>) -> Unit) =
        readableDatabase.query(
            TABLE_LOCATIONS, SCREEN_LOCATION_COLUMNS,
            "timestamp >= ? AND timestamp <= ?",
            arrayOf(startTimestamp.toString(), endTimestamp.toString()),
            null, null,
            "timestamp ASC, id ASC"
        ).use { it.forEachRow(onRow) }


    /**
    * Adds location to transmission queue.
    * @return The queue ID of the inserted row
    */
    fun addToQueue(locationId: Long, payload: String): Long {
        requireNotRestoring()
        val values = ContentValues().apply {
            put("location_id", locationId)
            put("payload", payload)
            put("retry_count", 0)
            put("created_at", System.currentTimeMillis() / 1000)
        }
        return writableDatabase.insert(TABLE_QUEUE, null, values)
    }

    fun getQueuedLocations(limit: Int = 10): List<QueuedLocation> {
        val locations = mutableListOf<QueuedLocation>()
        
        readableDatabase.query(
            TABLE_QUEUE,
            arrayOf("id", "location_id", "payload", "retry_count"),
            null, null, null, null,
            "retry_count ASC, created_at ASC",
            limit.toString()
        ).use { cursor ->
            while (cursor.moveToNext()) {
                locations.add(
                    QueuedLocation(
                        queueId = cursor.getLong(0),
                        locationId = cursor.getLong(1),
                        payload = cursor.getString(2),
                        retryCount = cursor.getInt(3)
                    )
                )
            }
        }
        
        return locations
    }

    fun removeFromQueueByLocationId(locationId: Long): Int {
        requireNotRestoring()
        return writableDatabase.delete(
            TABLE_QUEUE,
            "location_id = ?",
            arrayOf(locationId.toString())
        )
    }

    fun removeBatchFromQueue(queueIds: List<Long>) {
        requireNotRestoring()
        if (queueIds.isEmpty()) return

        val placeholders = queueIds.joinToString(",") { "?" }
        val args = queueIds.map { it.toString() }.toTypedArray()

        val deleted = writableDatabase.delete(
            TABLE_QUEUE,
            "id IN ($placeholders)",
            args
        )

        if (deleted > 0) {
            AppLogger.d(TAG, "Batch deleted $deleted queue items")
        }
    }

    fun deleteLocations(locationIds: List<Long>): Int {
        requireNotRestoring()
        if (locationIds.isEmpty()) return 0
        val placeholders = locationIds.joinToString(",") { "?" }
        val args = locationIds.map { it.toString() }.toTypedArray()
        return writableDatabase.delete(TABLE_LOCATIONS, "id IN ($placeholders)", args)
    }

    /** Sets or clears the free-text note on a single location. Pass null to clear. */
    fun updateLocationNote(id: Long, note: String?) {
        requireNotRestoring()
        val db = writableDatabase
        db.beginTransaction()
        try {
            db.update(TABLE_LOCATIONS, ContentValues().apply { put("note", note) }, "id = ?", arrayOf(id.toString()))
            db.execSQL(ColotaTables.MARK_EDITED, arrayOf(id))
            db.execSQL(ColotaTables.MARK_HISTORY_EDITED, arrayOf(id))
            db.setTransactionSuccessful()
        } finally {
            db.endTransaction()
        }
    }

    fun incrementRetryCount(queueId: Long, error: String? = null) {
        requireNotRestoring()
        writableDatabase.execSQL(
            "UPDATE $TABLE_QUEUE SET retry_count = retry_count + 1, last_error = ? WHERE id = ?",
            arrayOf<Any>(error ?: "", queueId)
        )
    }

    fun addTransition(payload: String): Long {
        requireNotRestoring()
        val values = ContentValues().apply { put("payload", payload) }
        return writableDatabase.insert(TABLE_TRANSITIONS, null, values)
    }

    /** By id only: a presence server must see a leave before the enter after it. */
    fun getQueuedTransitions(limit: Int): List<QueuedTransition> {
        val transitions = mutableListOf<QueuedTransition>()
        readableDatabase.query(
            TABLE_TRANSITIONS,
            arrayOf("id", "payload"),
            null, null, null, null,
            "id ASC",
            limit.toString()
        ).use { cursor ->
            while (cursor.moveToNext()) {
                transitions.add(QueuedTransition(id = cursor.getLong(0), payload = cursor.getString(1)))
            }
        }
        return transitions
    }

    fun removeTransitions(ids: List<Long>) {
        requireNotRestoring()
        if (ids.isEmpty()) return
        val placeholders = ids.joinToString(",") { "?" }
        writableDatabase.delete(TABLE_TRANSITIONS, "id IN ($placeholders)", ids.map { it.toString() }.toTypedArray())
    }

    fun getQueuedTransitionCount(): Int =
        readableDatabase.rawQuery("SELECT COUNT(*) FROM $TABLE_TRANSITIONS", null).use {
            if (it.moveToFirst()) it.getInt(0) else 0
        }

    fun clearTransitions(): Int {
        requireNotRestoring()
        return writableDatabase.delete(TABLE_TRANSITIONS, null, null)
    }


    data class Stats(val queued: Int, val sent: Int, val total: Int, val today: Int)

    fun getStats(): Stats {
        val query = """
            SELECT
                (SELECT COUNT(*) FROM $TABLE_QUEUE) as queued,
                (SELECT COUNT(*) FROM $TABLE_LOCATIONS WHERE sent = 1) as sent,
                (SELECT COUNT(*) FROM $TABLE_LOCATIONS) as total,
                (SELECT COUNT(*) FROM $TABLE_LOCATIONS WHERE timestamp >= ?) as today
        """.trimIndent()

        val todayStart = getTodayStartTimestamp()

        return readableDatabase.rawQuery(query, arrayOf(todayStart.toString())).use { cursor ->
            if (cursor.moveToFirst()) {
                Stats(
                    queued = cursor.getInt(0),
                    sent = cursor.getInt(1),
                    total = cursor.getInt(2),
                    today = cursor.getInt(3)
                )
            } else {
                Stats(0, 0, 0, 0)
            }
        }
    }

    fun markLocationsSent(locationIds: List<Long>) {
        requireNotRestoring()
        if (locationIds.isEmpty()) return
        val placeholders = locationIds.joinToString(",") { "?" }
        val args = locationIds.map { it.toString() }.toTypedArray()
        writableDatabase.execSQL(
            "UPDATE $TABLE_LOCATIONS SET sent = 1 WHERE id IN ($placeholders)",
            args
        )
    }

    fun getQueuedCount(): Int {
        return readableDatabase.rawQuery("SELECT COUNT(*) FROM $TABLE_QUEUE", null).use {
            if (it.moveToFirst()) it.getInt(0) else 0
        }
    }

    fun getDatabaseSizeMB(): Double {
        val dbPath = readableDatabase.path ?: return 0.0
        return java.io.File(dbPath).length() / (1024.0 * 1024.0)
    }

    fun snapshotTo(destFile: java.io.File) {
        requireNotRestoring()
        val db = writableDatabase
        val srcPath = db.path ?: throw IllegalStateException("Database path is null")

        // VACUUM INTO is transactional even under concurrent writers (SQLite 3.27+, API 30+).
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            db.execSQL("VACUUM INTO ?", arrayOf(destFile.absolutePath))
            return
        }

        // API 26-29 fallback. SQLite refuses a checkpoint inside a transaction, so the main file and its -wal
        // are copied together under the write lock (BEGIN IMMEDIATE) and merged in the copy.
        val destWal = java.io.File("${destFile.path}-wal")
        db.beginTransactionNonExclusive()
        try {
            java.io.File(srcPath).copyTo(destFile, overwrite = true)
            java.io.File("$srcPath-wal").takeIf { it.exists() }?.copyTo(destWal, overwrite = true)
            db.setTransactionSuccessful()
        } finally {
            db.endTransaction()
        }
        SQLiteDatabase.openDatabase(destFile.path, null, SQLiteDatabase.OPEN_READWRITE).use { copy ->
            copy.rawQuery("PRAGMA journal_mode = DELETE", null).use { it.moveToFirst() }
        }
        check(!destWal.exists()) { "Could not merge the WAL into the snapshot" }
    }

    fun clearSentHistory(): Int {
        requireNotRestoring()
        AppLogger.d(TAG, "Clearing sent history")
        return writableDatabase.delete(
            TABLE_LOCATIONS,
            "sent = 1",
            null
        )
    }

    fun clearQueue(): Int {
        requireNotRestoring()
        AppLogger.d(TAG, "Clearing queue")
        writableDatabase.delete(TABLE_TRANSITIONS, null, null)
        // Deleting locations cascades to their queue entries via FK ON DELETE CASCADE
        return writableDatabase.delete(
            TABLE_LOCATIONS,
            "id IN (SELECT location_id FROM $TABLE_QUEUE)",
            null
        )
    }

    /** Keeps the days Colota Server doesn't hold yet, so a paired phone never loses a point the archive lacks. */
    fun clearAllLocations(): Int {
        requireNotRestoring()
        val db = writableDatabase
        db.beginTransaction()
        try {
            // FK constraint: queue references locations
            db.delete(TABLE_QUEUE, "location_id IN (SELECT id FROM $TABLE_LOCATIONS WHERE $BACKED_UP)", null)
            db.delete(TABLE_TRANSITIONS, null, null)
            db.delete(TABLE_BOUNDARY_OVERRIDES, null, null) // derived state, no point keeping
            val deleted = db.delete(TABLE_LOCATIONS, BACKED_UP, null)
            db.setTransactionSuccessful()
            return deleted
        } finally {
            db.endTransaction()
        }
    }

    /**
     * Persists manual trip boundary edits. Existing pairs are overwritten, so splitting a boundary
     * the user previously merged (or the reverse) resolves to whichever action came last. Each
     * counts as an edit of the point after its boundary, so Colota Server gets it, and is stamped at
     * least a second after the edit it replaces, which may come from a browser whose clock runs ahead.
     */
    fun addBoundaryOverrides(overrides: List<Triple<Long, Long, Int>>): Int {
        requireNotRestoring()
        if (overrides.isEmpty()) return 0
        val now = System.currentTimeMillis() / 1000
        val db = writableDatabase
        var written = 0
        db.beginTransaction()
        try {
            db.compileStatement(
                "INSERT OR REPLACE INTO $TABLE_BOUNDARY_OVERRIDES " +
                    "(before_timestamp, after_timestamp, action, created_at) VALUES (?1, ?2, ?3, MAX(?4, " +
                    "COALESCE((SELECT created_at + 1 FROM $TABLE_BOUNDARY_OVERRIDES " +
                    "WHERE before_timestamp = ?1 AND after_timestamp = ?2), 0)))"
            ).use { stmt ->
                for ((before, after, action) in overrides) {
                    stmt.clearBindings()
                    stmt.bindLong(1, before)
                    stmt.bindLong(2, after)
                    stmt.bindLong(3, action.toLong())
                    stmt.bindLong(4, now)
                    if (stmt.executeInsert() != -1L) written++
                    db.execSQL(ColotaTables.MARK_TRIP_EDITED, arrayOf(after))
                    db.execSQL(ColotaTables.MARK_HISTORY_TRIP_EDITED, arrayOf(after))
                }
            }
            db.setTransactionSuccessful()
        } finally {
            db.endTransaction()
        }
        return written
    }

    fun getBoundaryOverrides(): List<Triple<Long, Long, Int>> {
        val out = mutableListOf<Triple<Long, Long, Int>>()
        readableDatabase.query(
            TABLE_BOUNDARY_OVERRIDES,
            arrayOf("before_timestamp", "after_timestamp", "action"),
            null, null, null, null,
            "before_timestamp ASC"
        ).use { c ->
            while (c.moveToNext()) {
                out.add(Triple(c.getLong(0), c.getLong(1), c.getInt(2)))
            }
        }
        return out
    }

    /** The boundary a retention age names, in seconds. The preview and the delete must share it or they drift. */
    /**
     * The boundary a retention age names, snapped to the start of that local day. A rolling instant
     * would move between the count and the delete the user then confirms, so the delete would take
     * slightly more than the confirmation named. Snapped, the boundary holds still, and the date the
     * confirmation prints is the whole of what goes.
     */
    private fun cutoffFor(days: Int): Long =
        LocalDate.now().minusDays(days.toLong()).atStartOfDay(ZoneId.systemDefault()).toEpochSecond()

    fun deleteOlderThan(days: Int): Int {
        requireNotRestoring()
        return writableDatabase.delete(
            TABLE_LOCATIONS, "timestamp < ? AND $BACKED_UP", arrayOf(cutoffFor(days).toString())
        )
    }

    /** What `deleteOlderThan(days)` would take, and the boundary it would take it at. */
    data class OlderThan(val total: Int, val cutoffSeconds: Long)

    /** Cheap: the timestamp index answers this without reading the table. Safe to call as the user types. */
    fun countOlderThan(days: Int): OlderThan {
        requireNotRestoring()
        val cutoff = cutoffFor(days)
        return OlderThan(countWhereOlder(" AND $BACKED_UP", arrayOf(cutoff.toString())), cutoff)
    }

    /**
     * Expensive: `sent` is not in any index, so this reads every matching row. Call it once, when a
     * delete is actually pressed, never on the way to one. Zero on a paired phone, which deletes only what Colota
     * Server holds.
     */
    fun countUnsentOlderThan(days: Int): Int {
        requireNotRestoring()
        val unpaired = "NOT EXISTS (SELECT 1 FROM ${ColotaTables.STATE})"
        return countWhereOlder(" AND sent = 0 AND $unpaired", arrayOf(cutoffFor(days).toString()))
    }

    /** The points before [beforeSeconds] that a bulk delete keeps because Colota Server lacks their day. */
    data class NotBackedUp(val points: Int, val days: Int)

    fun countNotBackedUp(beforeSeconds: Long): NotBackedUp {
        requireNotRestoring()
        if (DatabaseUtils.queryNumEntries(readableDatabase, ColotaTables.STATE) == 0L) return NotBackedUp(0, 0)
        return readableDatabase.rawQuery(
            "SELECT COUNT(*), COUNT(DISTINCT timestamp / 86400) FROM $TABLE_LOCATIONS " +
                "WHERE timestamp < ? AND NOT $BACKED_UP",
            arrayOf(beforeSeconds.toString())
        ).use { it.moveToFirst(); NotBackedUp(it.getInt(0), it.getInt(1)) }
    }

    private fun countWhereOlder(extra: String, args: Array<String>): Int =
        readableDatabase.rawQuery("SELECT COUNT(*) FROM $TABLE_LOCATIONS WHERE timestamp < ?$extra", args).use {
            if (it.moveToFirst()) it.getInt(0) else 0
        }

    fun deleteInRange(startTs: Long, endTs: Long): Int {
        requireNotRestoring()
        return writableDatabase.delete(
            TABLE_LOCATIONS,
            "timestamp >= ? AND timestamp <= ?",
            arrayOf(startTs.toString(), endTs.toString())
        )
    }

    /** Single-transaction multi-range delete. All ranges succeed or none do. */
    fun deleteInRanges(ranges: List<Pair<Long, Long>>): Int {
        requireNotRestoring()
        if (ranges.isEmpty()) return 0
        val db = writableDatabase
        var total = 0
        db.beginTransaction()
        try {
            for ((startTs, endTs) in ranges) {
                total += db.delete(
                    TABLE_LOCATIONS,
                    "timestamp >= ? AND timestamp <= ?",
                    arrayOf(startTs.toString(), endTs.toString())
                )
            }
            db.setTransactionSuccessful()
        } finally {
            db.endTransaction()
        }
        return total
    }

    /** Reclaims unused space. Call from background thread only. */
    /** False when the rewrite did not happen, so a caller cannot report a failure as nothing to release. */
    fun vacuum(): Boolean {
        requireNotRestoring()
        AppLogger.d(TAG, "Starting VACUUM + ANALYZE")
        return try {
            writableDatabase.execSQL("VACUUM")
            writableDatabase.execSQL("ANALYZE")
            AppLogger.d(TAG, "VACUUM + ANALYZE completed")
            true
        } catch (e: Exception) {
            AppLogger.e(TAG, "Vacuum failed (likely concurrent access)", e)
            false
        }
    }


    fun saveSetting(key: String, value: String) {
        requireNotRestoring()
        val values = ContentValues().apply {
            put("key", key)
            put("value", value)
        }
        writableDatabase.insertWithOnConflict(
            TABLE_SETTINGS,
            null,
            values,
            SQLiteDatabase.CONFLICT_REPLACE
        )
    }

    fun getSetting(key: String, defaultValue: String? = null): String? {
        return readableDatabase.query(
            TABLE_SETTINGS,
            arrayOf("value"),
            "key = ?",
            arrayOf(key),
            null, null, null
        ).use {
            if (it.moveToFirst()) it.getString(0)?.trim() else defaultValue
        }
    }

    fun getAllSettings(): Map<String, String> {
        val settings = mutableMapOf<String, String>()

        try {
            loadSettingsInto(settings)
        } catch (e: Exception) {
            AppLogger.e(TAG, "Error loading settings", e)
        }

        return settings
    }

    /** Throws on a read failure, because JS seeds the table with defaults when this comes back empty. */
    fun getAllSettingsOrThrow(): Map<String, String> {
        val settings = mutableMapOf<String, String>()
        loadSettingsInto(settings)
        return settings
    }

    private fun loadSettingsInto(settings: MutableMap<String, String>) {
        readableDatabase.query(
            TABLE_SETTINGS,
            arrayOf("key", "value"),
            null, null, null, null, null
        ).use { cursor ->
            val keyIdx = cursor.getColumnIndexOrThrow("key")
            val valIdx = cursor.getColumnIndexOrThrow("value")

            while (cursor.moveToNext()) {
                val key = cursor.getString(keyIdx)
                val value = cursor.getString(valIdx)
                if (key != null && value != null) {
                    settings[key] = value
                }
            }
        }
    }

    /**
     * Returns distinct dates (YYYY-MM-DD) that have location data within the range.
     * Used by the calendar view to show activity dots.
     */
    fun getDaysWithData(startTimestamp: Long, endTimestamp: Long): List<String> {
        val days = mutableListOf<String>()
        try {
            readableDatabase.rawQuery(
                """
                SELECT DISTINCT strftime('%Y-%m-%d', timestamp, 'unixepoch', 'localtime') as day
                FROM $TABLE_LOCATIONS
                WHERE timestamp >= ? AND timestamp <= ?
                ORDER BY day ASC
                """.trimIndent(),
                arrayOf(startTimestamp.toString(), endTimestamp.toString())
            ).use { cursor ->
                while (cursor.moveToNext()) {
                    days.add(cursor.getString(0))
                }
            }
        } catch (e: Exception) {
            AppLogger.e(TAG, "Error getting days with data", e)
        }
        return days
    }

    /**
     * Returns date strings (YYYY-MM-DD) in the range with at least one annotated
     * location (non-empty note). Used by the calendar to flag days that have notes.
     */
    fun getDaysWithNotes(startTimestamp: Long, endTimestamp: Long): List<String> {
        val days = mutableListOf<String>()
        try {
            readableDatabase.rawQuery(
                """
                SELECT DISTINCT strftime('%Y-%m-%d', timestamp, 'unixepoch', 'localtime') as day
                FROM $TABLE_LOCATIONS
                WHERE timestamp >= ? AND timestamp <= ? AND note IS NOT NULL AND note != ''
                ORDER BY day ASC
                """.trimIndent(),
                arrayOf(startTimestamp.toString(), endTimestamp.toString())
            ).use { cursor ->
                while (cursor.moveToNext()) {
                    days.add(cursor.getString(0))
                }
            }
        } catch (e: Exception) {
            AppLogger.e(TAG, "Error getting days with notes", e)
        }
        return days
    }

    private fun getTodayStartTimestamp(): Long =
        LocalDate.now().atStartOfDay(ZoneId.systemDefault()).toEpochSecond()

}

data class QueuedTransition(val id: Long, val payload: String)

/**
 * Data container for queued location records.
 */
data class QueuedLocation(
    val queueId: Long,
    val locationId: Long,
    val payload: String,
    val retryCount: Int
)