/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

package com.Colota.colotaserver.takeover

import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteStatement
import com.Colota.colotaserver.blocks.DayBlocks.SECONDS_PER_DAY
import com.Colota.colotaserver.blocks.PointRows
import com.Colota.colotaserver.blocks.PointRows.BEARING
import com.Colota.colotaserver.blocks.PointRows.DEGREES
import com.Colota.colotaserver.blocks.PointRows.SPEED
import com.Colota.colotaserver.blocks.TripEdits
import com.Colota.colotaserver.format.BlockPoint
import com.Colota.colotaserver.format.BlockPoint.Companion.UNKNOWN
import com.Colota.data.ColotaTables.HISTORY
import com.Colota.data.ColotaTables.TRASH
import com.Colota.data.DatabaseHelper.Companion.TABLE_LOCATIONS
import com.Colota.data.inTransaction

/** The account's history as `locations` rows: points the server holds, which this phone never sends. */
internal object HistoryRows {

    private const val INSERT = "INSERT INTO $TABLE_LOCATIONS (latitude, longitude, accuracy, altitude, speed, bearing, " +
        "battery, battery_status, timestamp, sent, note, created_at, time_zone) " +
        "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)"

    private val LATITUDES = -900_000_000..900_000_000
    private val LONGITUDES = -1_800_000_000..1_800_000_000

    /**
     * Inserts the points of [day] the phone doesn't hold yet at the same second and position, so a takeover read twice
     * or a phone restoring its own history adds nothing, and lists each in `colota_history` in the same transaction,
     * so no pass seals one as this phone's. A point without a valid position is left out. The points' trip edits are
     * kept as the app's.
     */
    fun take(db: SQLiteDatabase, day: Int, points: List<BlockPoint>, nowSeconds: Long) = db.inTransaction {
        val held = PointRows.held(db, day, own = false)
        db.compileStatement(INSERT).use { insert ->
            db.compileStatement("INSERT INTO $HISTORY (id) VALUES (?)").use { listed ->
                for (point in points) {
                    if (point.lat !in LATITUDES || point.lon !in LONGITUDES) continue
                    val timestamp = day * SECONDS_PER_DAY + point.time
                    if (!held.add(PointRows.Held(timestamp, point.lat, point.lon))) continue
                    insert.bind(point, timestamp, nowSeconds)
                    listed.bindLong(1, insert.executeInsert())
                    listed.executeInsert()
                }
            }
        }
        TripEdits.take(db, day, points, nowSeconds)
    }

    /** The newest UTC day a takeover took points of, trashed ones included, or null before it took any. */
    fun lastDay(db: SQLiteDatabase): Int? = db.rawQuery(
        "SELECT MAX(timestamp) FROM (SELECT id, timestamp FROM $TABLE_LOCATIONS UNION ALL " +
            "SELECT id, timestamp FROM $TRASH) WHERE id IN (SELECT id FROM $HISTORY)",
        null
    ).use { if (it.moveToFirst() && !it.isNull(0)) (it.getLong(0) / SECONDS_PER_DAY).toInt() else null }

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
