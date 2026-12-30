/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

package com.Colota.colotaserver.blocks

import android.database.Cursor
import android.database.sqlite.SQLiteDatabase
import com.Colota.colotaserver.blocks.DayBlocks.SECONDS_PER_DAY
import com.Colota.colotaserver.format.BlockPoint
import com.Colota.colotaserver.format.BlockPoint.Companion.UNKNOWN
import com.Colota.colotaserver.format.TripEdit
import com.Colota.data.ColotaTables.OWN
import com.Colota.data.ColotaTables.TRASH
import com.Colota.data.DatabaseHelper.Companion.TABLE_LOCATIONS
import java.time.DateTimeException
import java.time.ZoneId
import java.time.ZoneOffset
import kotlin.math.abs
import kotlin.math.roundToInt

/** A day's points as FORMATS.md stores them: rounded to each column's unit, anything missing or impossible unknown. */
internal object PointRows {

    // What a block stores per unit of the locations column; HistoryRows turns it back.
    const val DEGREES = 1e7
    const val SPEED = 100.0
    const val BEARING = 10.0

    private val knownZones by lazy { ZoneId.getAvailableZoneIds() }

    private const val COLUMNS = "id, timestamp, latitude, longitude, accuracy, altitude, speed, bearing, battery, " +
        "battery_status, time_zone, note"
    // Every point the phone holds, trashed ones included; filter them by OWN for those it sends.
    private const val ROWS = "(SELECT $COLUMNS FROM $TABLE_LOCATIONS UNION ALL SELECT $COLUMNS FROM $TRASH)"

    /**
     * The points of [day] this phone sends, each numbered by its id minus [uploadBase] and with the trip edit before
     * it. Trashed points count, since the server keeps them until their entry is due.
     */
    fun day(db: SQLiteDatabase, day: Int, uploadBase: Long): List<BlockPoint> {
        val edits = TripEdits.ofDay(db, day)
        return db.rawQuery(
            "SELECT $COLUMNS FROM $ROWS WHERE timestamp >= ? AND timestamp < ? AND $OWN ORDER BY timestamp, id",
            arrayOf((day * SECONDS_PER_DAY).toString(), ((day + 1) * SECONDS_PER_DAY).toString())
        ).use { cursor ->
            buildList {
                while (cursor.moveToNext()) {
                    // Ids only rise and are never reused, so a point saved later always lands above the day's blocks.
                    val upload = cursor.getLong(0) - uploadBase
                    require(upload in 1..Int.MAX_VALUE) { "Upload number $upload out of range" }
                    add(point(cursor, day, upload.toInt(), edits[cursor.getLong(1)]))
                }
            }
        }
    }

    /** A point a live link sends, with the `locations` id it came from and its UTC day. */
    class Live(val id: Long, val day: Int, val point: BlockPoint)

    /**
     * Up to [limit] `locations` rows above id [afterId] recorded at or after [since] (Unix seconds), by id, with
     * their time and position only, which is all the viewer's page shows.
     */
    fun live(db: SQLiteDatabase, afterId: Long, since: Long, limit: Int): List<Live> =
        db.rawQuery(
            "SELECT id, timestamp, latitude, longitude FROM $TABLE_LOCATIONS WHERE id > ? AND timestamp >= ? " +
                "ORDER BY id LIMIT ?",
            arrayOf(afterId.toString(), since.toString(), limit.toString())
        ).use { cursor ->
            buildList {
                while (cursor.moveToNext()) {
                    val day = Math.floorDiv(cursor.getLong(1), SECONDS_PER_DAY).toInt()
                    val shared = BlockPoint(
                        time = (cursor.getLong(1) - day * SECONDS_PER_DAY).toInt(),
                        lat = cursor.scaled(2, DEGREES), lon = cursor.scaled(3, DEGREES),
                        accuracy = UNKNOWN, altitude = UNKNOWN, speed = UNKNOWN, bearing = UNKNOWN,
                        battery = UNKNOWN, batteryStatus = UNKNOWN, zone = "UTC", note = null, upload = UNKNOWN
                    )
                    add(Live(cursor.getLong(0), day, shared))
                }
            }
        }

    /** The newest `locations` id, 0 without one. */
    fun newestId(db: SQLiteDatabase): Long =
        db.rawQuery("SELECT coalesce(max(id), 0) FROM $TABLE_LOCATIONS", null).use { it.moveToFirst(); it.getLong(0) }

    /** The second and position of a point, in a block's units. */
    data class Held(val timestamp: Long, val lat: Int, val lon: Int)

    /**
     * Every point of [day] the phone holds, or with [own] those it sends, trashed ones included, so a point read from
     * the server can be told apart from one the phone has.
     */
    fun held(db: SQLiteDatabase, day: Int, own: Boolean): MutableSet<Held> {
        return db.rawQuery(
            "SELECT timestamp, latitude, longitude FROM $ROWS WHERE timestamp >= ? AND timestamp < ?" +
                if (own) " AND $OWN" else "",
            arrayOf((day * SECONDS_PER_DAY).toString(), ((day + 1) * SECONDS_PER_DAY).toString())
        ).use { cursor ->
            mutableSetOf<Held>().apply {
                while (cursor.moveToNext()) {
                    add(Held(cursor.getLong(0), degrees(cursor.getDouble(1)), degrees(cursor.getDouble(2))))
                }
            }
        }
    }

    private fun degrees(value: Double) = if (value.isFinite()) (value * DEGREES).roundToInt() else UNKNOWN

    /** An IANA name for a zone ID; a fixed offset becomes its `Etc/GMT` zone, or UTC without a whole hour. */
    fun ianaZone(id: String?): String {
        if (id == null) return "UTC"
        if (id in knownZones) return id
        val offset = try {
            ZoneId.of(id).normalized() as? ZoneOffset
        } catch (e: DateTimeException) {
            null
        } ?: return "UTC"
        val hours = offset.totalSeconds / 3600
        return when {
            offset.totalSeconds % 3600 != 0 || hours == 0 -> "UTC"
            // Etc zones count the other way round: Etc/GMT-5 is five hours ahead of UTC.
            else -> "Etc/GMT${if (hours > 0) "-" else "+"}${abs(hours)}"
        }
    }

    private fun point(cursor: Cursor, day: Int, upload: Int, edit: TripEdit?) = BlockPoint(
        time = (cursor.getLong(1) - day * SECONDS_PER_DAY).toInt(),
        lat = cursor.scaled(2, DEGREES),
        lon = cursor.scaled(3, DEGREES),
        accuracy = cursor.scaled(4, 1.0),
        altitude = cursor.scaled(5, 1.0),
        speed = cursor.scaled(6, SPEED),
        bearing = cursor.scaled(7, BEARING),
        battery = cursor.scaled(8, 1.0).takeIf { it in 0..100 } ?: UNKNOWN,
        batteryStatus = cursor.scaled(9, 1.0).takeIf { it in 1..3 } ?: UNKNOWN,
        zone = ianaZone(cursor.getString(10)),
        note = cursor.getString(11),
        upload = upload,
        edit = edit
    )

    private fun Cursor.scaled(column: Int, factor: Double): Int {
        if (isNull(column)) return UNKNOWN
        val value = getDouble(column) * factor
        // Also false for NaN and infinity.
        return if (abs(value) < Int.MAX_VALUE) value.roundToInt() else UNKNOWN
    }
}
