/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

package com.Colota.colotaserver.trash

import android.database.sqlite.SQLiteDatabase
import com.Colota.colotaserver.TrashEntry
import com.Colota.colotaserver.blocks.DayBlocks.SECONDS_PER_DAY
import com.Colota.colotaserver.blocks.PointRows
import com.Colota.data.ColotaTables.BLOCKS
import com.Colota.data.ColotaTables.DAYS
import com.Colota.data.ColotaTables.OWN
import com.Colota.data.ColotaTables.TRASH
import com.Colota.data.DatabaseHelper.Companion.TABLE_LOCATIONS
import java.time.Instant
import java.time.ZoneId

/**
 * Hides the points of the account's trash on this phone by moving them out of `locations` into [TRASH], so no screen,
 * export or sync reads them, and moves them back once the server no longer lists their entry. A point is trashed when
 * its local date in its own zone lies in an entry and it was recorded until the entry's `trashedAt`, the rule the
 * browser uses.
 */
internal object TrashedPoints {

    const val COLUMNS = "id, latitude, longitude, accuracy, altitude, speed, bearing, battery, " +
        "battery_status, timestamp, endpoint, sent, note, created_at, time_zone"
    // A zone is at most 14 hours from UTC.
    private const val ZONE_SECONDS = 14 * 3600L
    // Below SQLite's 999 bound variables.
    private const val IDS_PER_STATEMENT = 500

    // A point outside every block waits until it is sealed: moved back later, it would carry an upload number the
    // day's blocks already passed and never be sent. Points this phone doesn't send can always go.
    private const val MOVABLE = "(NOT $OWN OR EXISTS (SELECT 1 FROM $BLOCKS b JOIN $DAYS d " +
        "ON d.day = b.day AND d.series = b.series WHERE b.day = $TABLE_LOCATIONS.timestamp / 86400 " +
        "AND $TABLE_LOCATIONS.id - d.upload_base BETWEEN b.first AND b.last))"

    /** Moves back the points of entries [entries] no longer lists, then hides what each entry covers. */
    fun apply(db: SQLiteDatabase, entries: List<TrashEntry>): Int {
        val listed = entries.mapTo(HashSet()) { it.id }
        val restored = entryIds(db).filter { it !in listed }.sumOf { restore(db, it) }
        return restored + entries.sumOf { hide(db, it) }
    }

    /** Moves every trashed point back, for a phone that unpairs and has no server to restore from. */
    fun restoreAll(db: SQLiteDatabase): Int = entryIds(db).sumOf { restore(db, it) }

    private fun entryIds(db: SQLiteDatabase): List<String> =
        db.rawQuery("SELECT DISTINCT entry FROM $TRASH", null).use { cursor ->
            buildList { while (cursor.moveToNext()) add(cursor.getString(0)) }
        }

    private fun restore(db: SQLiteDatabase, entry: String): Int {
        // A day that couldn't be replaced while its points were away gets planned again.
        db.execSQL(
            "UPDATE $DAYS SET dirty = 1 WHERE day IN (SELECT timestamp / 86400 FROM $TRASH WHERE entry = ?)",
            arrayOf(entry)
        )
        // A backup restored meanwhile can hold the same row already.
        db.execSQL(
            "INSERT OR IGNORE INTO $TABLE_LOCATIONS ($COLUMNS) SELECT $COLUMNS FROM $TRASH WHERE entry = ?",
            arrayOf(entry)
        )
        return db.delete(TRASH, "entry = ?", arrayOf(entry))
    }

    /** Whether a point of [entry] is still in `locations`, as one no block holds yet. */
    fun waiting(db: SQLiteDatabase, entry: TrashEntry): Boolean = matching(db, entry, movable = false).isNotEmpty()

    /** Drops the points of [entry], which the server deletes for good. */
    fun drop(db: SQLiteDatabase, entry: String) = db.delete(TRASH, "entry = ?", arrayOf(entry))

    /** Whether a point at [timestamp] in [zone] lies in [entry], by the browser's rule. */
    fun covers(entry: TrashEntry, timestamp: Long, zone: ZoneId): Boolean =
        timestamp <= entry.trashedAt &&
            Instant.ofEpochSecond(timestamp).atZone(zone).toLocalDate() in entry.from..entry.to

    fun zoneOf(name: String?): ZoneId = ZoneId.of(PointRows.ianaZone(name))

    private fun hide(db: SQLiteDatabase, entry: TrashEntry): Int {
        val ids = matching(db, entry, movable = true)
        for (chunk in ids.chunked(IDS_PER_STATEMENT)) {
            val marks = chunk.joinToString { "?" }
            val args = chunk.map { it.toString() }.toTypedArray()
            db.execSQL(
                "INSERT OR REPLACE INTO $TRASH (entry, $COLUMNS) " +
                    "SELECT ?, $COLUMNS FROM $TABLE_LOCATIONS WHERE id IN ($marks)",
                arrayOf<Any>(entry.id, *args)
            )
            db.delete(TABLE_LOCATIONS, "id IN ($marks)", args)
        }
        return ids.size
    }

    /** The ids of the `locations` rows [entry] covers, with [movable] only those that may move now. */
    private fun matching(db: SQLiteDatabase, entry: TrashEntry, movable: Boolean): List<Long> {
        val start = entry.from.toEpochDay() * SECONDS_PER_DAY - ZONE_SECONDS
        val end = minOf((entry.to.toEpochDay() + 1) * SECONDS_PER_DAY + ZONE_SECONDS, entry.trashedAt + 1)
        val zones = HashMap<String?, ZoneId>()
        val which = if (movable) MOVABLE else "NOT $MOVABLE"
        return db.rawQuery(
            "SELECT id, timestamp, time_zone FROM $TABLE_LOCATIONS WHERE timestamp >= ? AND timestamp < ? AND $which",
            arrayOf(start.toString(), end.toString())
        ).use { cursor ->
            buildList {
                while (cursor.moveToNext()) {
                    val zone = zones.getOrPut(cursor.getString(2)) { zoneOf(cursor.getString(2)) }
                    if (covers(entry, cursor.getLong(1), zone)) add(cursor.getLong(0))
                }
            }
        }
    }
}
