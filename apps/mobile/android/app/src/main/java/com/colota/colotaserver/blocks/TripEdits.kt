/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

package com.Colota.colotaserver.blocks

import android.database.sqlite.SQLiteDatabase
import com.Colota.colotaserver.blocks.DayBlocks.SECONDS_PER_DAY
import com.Colota.colotaserver.format.BlockPoint
import com.Colota.colotaserver.format.TripEdit
import com.Colota.data.DatabaseHelper.Companion.BOUNDARY_ACTION_MERGE
import com.Colota.data.DatabaseHelper.Companion.BOUNDARY_ACTION_SPLIT
import com.Colota.data.DatabaseHelper.Companion.TABLE_BOUNDARY_OVERRIDES
import com.Colota.data.DatabaseHelper.Companion.TABLE_LOCATIONS

/** The app's trip edits as blocks carry them: on the point after the boundary, with the seconds back to the other. */
internal object TripEdits {

    /**
     * The edits at the points of [day], by the point's Unix second: those whose point before is the one `locations`
     * holds right before it, so the edits the app's trip rule applies.
     */
    fun ofDay(db: SQLiteDatabase, day: Int): Map<Long, TripEdit> = db.rawQuery(
        "SELECT after_timestamp, after_timestamp - before_timestamp, action FROM $TABLE_BOUNDARY_OVERRIDES o " +
            "WHERE after_timestamp >= ? AND after_timestamp < ? " +
            "AND after_timestamp - before_timestamp <= ${Int.MAX_VALUE} " +
            "AND action IN ($BOUNDARY_ACTION_MERGE, $BOUNDARY_ACTION_SPLIT) AND before_timestamp = " +
            "(SELECT MAX(timestamp) FROM $TABLE_LOCATIONS WHERE timestamp < o.after_timestamp)",
        arrayOf((day * SECONDS_PER_DAY).toString(), ((day + 1) * SECONDS_PER_DAY).toString())
    ).use { cursor ->
        buildMap {
            while (cursor.moveToNext()) put(cursor.getLong(0), TripEdit(cursor.getInt(1), cursor.getInt(2)))
        }
    }

    /**
     * Keeps the edits of [points], read from the server, as the app's own; an edit the phone holds stays. Stamped 0,
     * since a block doesn't say when its edit was made and the account's list counts over it.
     */
    fun take(db: SQLiteDatabase, day: Int, points: List<BlockPoint>) {
        db.compileStatement(
            "INSERT OR IGNORE INTO $TABLE_BOUNDARY_OVERRIDES (before_timestamp, after_timestamp, action, created_at) " +
                "VALUES (?, ?, ?, ?)"
        ).use { insert ->
            for (point in points) {
                val edit = point.edit ?: continue
                val after = day * SECONDS_PER_DAY + point.time
                insert.clearBindings()
                insert.bindLong(1, after - edit.gap)
                insert.bindLong(2, after)
                insert.bindLong(3, edit.action.toLong())
                insert.bindLong(4, 0)
                insert.executeInsert()
            }
        }
    }
}
