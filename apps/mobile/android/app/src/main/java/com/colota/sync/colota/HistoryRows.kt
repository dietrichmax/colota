/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

package com.Colota.sync.colota

import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteStatement
import com.Colota.data.ColotaTables.HISTORY
import com.Colota.data.DatabaseHelper.Companion.TABLE_LOCATIONS
import com.Colota.sync.colota.BlockPoint.Companion.UNKNOWN
import com.Colota.sync.colota.DayBlocks.SECONDS_PER_DAY
import com.Colota.sync.colota.PointRows.BEARING
import com.Colota.sync.colota.PointRows.DEGREES
import com.Colota.sync.colota.PointRows.SPEED
import kotlin.math.roundToInt

/** The account's history as `locations` rows: points the server holds, which this phone never sends. */
internal object HistoryRows {

    private const val INSERT = "INSERT INTO $TABLE_LOCATIONS (latitude, longitude, accuracy, altitude, speed, bearing, " +
        "battery, battery_status, timestamp, sent, note, created_at, time_zone) " +
        "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)"

    private val LATITUDES = -900_000_000..900_000_000
    private val LONGITUDES = -1_800_000_000..1_800_000_000

    private data class Key(val timestamp: Long, val lat: Int, val lon: Int)

    /**
     * Inserts the points of [day] the phone doesn't hold yet at the same second and position, so a takeover read twice
     * or a phone restoring its own history adds nothing, and lists each in `colota_history` in the same transaction,
     * so no pass seals one as this phone's. A point without a valid position is left out.
     */
    fun take(db: SQLiteDatabase, day: Int, points: List<BlockPoint>, nowSeconds: Long) = db.inTransaction {
        val held = held(db, day)
        db.compileStatement(INSERT).use { insert ->
            db.compileStatement("INSERT INTO $HISTORY (id) VALUES (?)").use { listed ->
                for (point in points) {
                    if (point.lat !in LATITUDES || point.lon !in LONGITUDES) continue
                    val timestamp = day * SECONDS_PER_DAY + point.time
                    if (!held.add(Key(timestamp, point.lat, point.lon))) continue
                    insert.bind(point, timestamp, nowSeconds)
                    listed.bindLong(1, insert.executeInsert())
                    listed.executeInsert()
                }
            }
        }
    }

    /** The second and position of every point the phone holds on [day], in a block's units. */
    private fun held(db: SQLiteDatabase, day: Int): MutableSet<Key> = db.rawQuery(
        "SELECT timestamp, latitude, longitude FROM $TABLE_LOCATIONS WHERE timestamp >= ? AND timestamp < ?",
        arrayOf((day * SECONDS_PER_DAY).toString(), ((day + 1) * SECONDS_PER_DAY).toString())
    ).use { cursor ->
        mutableSetOf<Key>().apply {
            while (cursor.moveToNext()) {
                add(Key(cursor.getLong(0), degrees(cursor.getDouble(1)), degrees(cursor.getDouble(2))))
            }
        }
    }

    private fun degrees(value: Double) = if (value.isFinite()) (value * DEGREES).roundToInt() else UNKNOWN

    private fun SQLiteStatement.bind(point: BlockPoint, timestamp: Long, nowSeconds: Long) {
        clearBindings()
        bindDouble(1, point.lat / DEGREES)
        bindDouble(2, point.lon / DEGREES)
        bindKnown(3, point.accuracy, 1.0)
        bindKnown(4, point.altitude, 1.0)
        bindKnown(5, point.speed, SPEED)
        bindKnown(6, point.bearing, BEARING)
        bindKnown(7, point.battery, 1.0)
        bindKnown(8, point.batteryStatus, 1.0)
        bindLong(9, timestamp)
        if (point.note == null) bindNull(10) else bindString(10, point.note)
        bindLong(11, nowSeconds)
        bindString(12, point.zone)
    }

    /** The column's value in the unit `locations` keeps, as `PointRows` scaled it by [factor]. */
    private fun SQLiteStatement.bindKnown(index: Int, value: Int, factor: Double) = when {
        value == UNKNOWN -> bindNull(index)
        factor == 1.0 -> bindLong(index, value.toLong())
        else -> bindDouble(index, value / factor)
    }
}
