/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

package com.Colota.colotaserver.status

import android.database.sqlite.SQLiteDatabase
import com.Colota.colotaserver.blocks.DayBlocks.SECONDS_PER_DAY
import com.Colota.data.ColotaTables.BLOCKS
import com.Colota.data.ColotaTables.DAYS
import com.Colota.data.ColotaTables.FIRST_DAY
import com.Colota.data.ColotaTables.OWN
import com.Colota.data.ColotaTables.PENDING
import com.Colota.data.ColotaTables.STATE
import com.Colota.data.ColotaTables.STORED
import com.Colota.data.DatabaseHelper.Companion.TABLE_LOCATIONS

/** How many points this phone sends are on no block the server stored, and the time of the oldest. */
internal object UnsentPoints {

    // A day that is neither dirty nor waiting for a block was planned with nothing left over, so its stored blocks hold
    // every point a day was given; only those days and the points no day was given yet are checked.
    private const val SQL = """
        SELECT COUNT(*), MIN(timestamp) FROM (
            SELECT id, timestamp FROM $TABLE_LOCATIONS WHERE id > (SELECT seen_id FROM $STATE)
            UNION ALL
            SELECT l.id, l.timestamp FROM (
                SELECT day FROM $DAYS WHERE dirty = 1 AND day >= $FIRST_DAY
                UNION SELECT day FROM $BLOCKS WHERE state = $PENDING
            ) c JOIN $TABLE_LOCATIONS l
                ON l.timestamp >= c.day * $SECONDS_PER_DAY AND l.timestamp < (c.day + 1) * $SECONDS_PER_DAY
            WHERE l.id <= (SELECT seen_id FROM $STATE)
        ) p
        WHERE id <= ? AND timestamp >= $FIRST_DAY * $SECONDS_PER_DAY AND $OWN AND NOT EXISTS (
            SELECT 1 FROM $BLOCKS b JOIN $DAYS d ON d.day = b.day AND d.series = b.series
            WHERE b.day = p.timestamp / $SECONDS_PER_DAY AND b.state = $STORED
                AND p.id - d.upload_base BETWEEN b.first AND b.last
        )
    """

    /** Counts only points up to locations id [upTo], so a point recorded during a pass doesn't count as left behind. */
    fun read(db: SQLiteDatabase, upTo: Long): Pair<Int, Long?> =
        db.rawQuery(SQL, arrayOf(upTo.toString())).use {
            it.moveToFirst()
            it.getInt(0) to if (it.isNull(1)) null else it.getLong(1)
        }
}
