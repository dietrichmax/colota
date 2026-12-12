/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

package com.Colota.colotaserver.blocks

import android.database.sqlite.SQLiteDatabase
import com.Colota.colotaserver.blocks.DayBlocks.SECONDS_PER_DAY
import com.Colota.colotaserver.format.ColotaObjects
import com.Colota.data.ColotaTables.DAYS
import com.Colota.data.ColotaTables.OWN
import com.Colota.data.ColotaTables.STATE
import com.Colota.data.DatabaseHelper.Companion.TABLE_LOCATIONS
import com.Colota.data.inTransaction

/** Gives the days of every point saved since the last pass, imported or late ones included, the `dirty` flag. */
internal object NewPointDays {

    private const val IDS_PER_STEP = 50_000L

    /** Marks every id up to [newest]; in steps, so the first pass over years of history doesn't hold up recording. */
    fun mark(db: SQLiteDatabase, newest: Long) {
        do {
            val more = db.inTransaction { markStep(db, newest) }
        } while (more)
    }

    /** Marks the days of the next [IDS_PER_STEP] ids up to [newest]; false once there are none. */
    private fun markStep(db: SQLiteDatabase, newest: Long): Boolean {
        val seen = db.rawQuery("SELECT seen_id FROM $STATE", null).use { it.moveToFirst(); it.getLong(0) }
        if (newest <= seen) return false
        val upTo = minOf(newest, seen + IDS_PER_STEP)
        val days = db.rawQuery(
            "SELECT DISTINCT timestamp / $SECONDS_PER_DAY FROM $TABLE_LOCATIONS WHERE id > ? AND id <= ?",
            arrayOf(seen.toString(), upTo.toString())
        ).use { buildList { while (it.moveToNext()) add(it.getLong(0)) } }
        for (day in days) {
            // Numbers count from the day's first point, so the server doesn't learn how many points the phone holds.
            db.execSQL(
                "INSERT OR IGNORE INTO $DAYS (day, series, upload_base, dirty, over, edits) " +
                    "SELECT ?, ?, MIN(id) - 1, 1, 0, 0 FROM $TABLE_LOCATIONS WHERE timestamp >= ? AND timestamp < ? " +
                    "AND $OWN",
                arrayOf<Any>(day, ColotaObjects.newId(), day * SECONDS_PER_DAY, (day + 1) * SECONDS_PER_DAY)
            )
            db.execSQL("UPDATE $DAYS SET dirty = 1 WHERE day = ?", arrayOf(day))
        }
        db.execSQL("UPDATE $STATE SET seen_id = ?", arrayOf(upTo))
        return true
    }
}
