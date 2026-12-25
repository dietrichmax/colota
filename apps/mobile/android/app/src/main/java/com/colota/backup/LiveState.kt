/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

package com.Colota.backup

import android.database.sqlite.SQLiteDatabase
import com.Colota.colotaserver.sync.ColotaState
import com.Colota.data.ColotaTables.BLOCKS
import com.Colota.data.ColotaTables.DAYS
import com.Colota.data.ColotaTables.HISTORY
import com.Colota.data.ColotaTables.PHONE_TRASH
import com.Colota.data.ColotaTables.PLACES
import com.Colota.data.ColotaTables.PURGE
import com.Colota.data.ColotaTables.PURGE_DAYS
import com.Colota.data.ColotaTables.STATE
import com.Colota.data.ColotaTables.TRASH
import com.Colota.data.DatabaseHelper.Companion.TABLE_LOCATIONS
import java.io.File

/** What a restored database takes from the live one instead of the archive. */
internal object LiveState {

    /**
     * Keeps the live location id sequence when it is higher, since Colota Server numbers a point by its id, and the
     * live Colota Server tables but the synced places list, since the sync state belongs to this phone's keys, which
     * no backup holds.
     */
    fun keep(candidate: File, live: String) {
        SQLiteDatabase.openDatabase(candidate.absolutePath, null, SQLiteDatabase.OPEN_READWRITE).use { db ->
            db.rawQuery("PRAGMA journal_mode=DELETE", null).use { it.moveToFirst() }
            db.execSQL("ATTACH DATABASE ? AS live", arrayOf(live))
            db.beginTransaction()
            try {
                keepIdsRising(db)
                keepColotaTables(db)
                db.setTransactionSuccessful()
            } finally {
                db.endTransaction()
            }
        }
    }

    private fun keepIdsRising(db: SQLiteDatabase) {
        db.execSQL(
            "INSERT INTO main.sqlite_sequence (name, seq) SELECT ?, 0 " +
                "WHERE NOT EXISTS (SELECT 1 FROM main.sqlite_sequence WHERE name = ?)",
            arrayOf(TABLE_LOCATIONS, TABLE_LOCATIONS)
        )
        db.execSQL(
            "UPDATE main.sqlite_sequence SET seq = " +
                "MAX(seq, COALESCE((SELECT seq FROM live.sqlite_sequence WHERE name = ?), 0)) WHERE name = ?",
            arrayOf(TABLE_LOCATIONS, TABLE_LOCATIONS)
        )
    }

    private fun keepColotaTables(db: SQLiteDatabase) {
        for (table in listOf(STATE, DAYS, BLOCKS, TRASH, PHONE_TRASH, PURGE, PURGE_DAYS)) {
            val columns = db.rawQuery("PRAGMA live.table_info($table)", null).use { cursor ->
                generateSequence { if (cursor.moveToNext()) cursor.getString(1) else null }.joinToString()
            }
            db.execSQL("DELETE FROM main.$table")
            db.execSQL("INSERT INTO main.$table ($columns) SELECT $columns FROM live.$table")
        }
        // The live history ids name live rows, not restored ones.
        db.execSQL("DELETE FROM main.$HISTORY")
        // Without a synced list the next sync merges the restored places into the account's, so the places named
        // since the backup stay.
        db.execSQL("DELETE FROM main.$PLACES")
        val restored = db.rawQuery("SELECT COALESCE(MAX(id), 0) FROM main.$TABLE_LOCATIONS", null)
            .use { it.moveToFirst(); it.getLong(0) }
        // A fresh account sends the restored points; one that gave points to days or took over an account never does,
        // since their ids can lie inside its days.
        db.execSQL(
            "UPDATE main.$STATE SET seen_id = MAX(seen_id, ?), base_id = MAX(base_id, ?) " +
                "WHERE takeover != ${ColotaState.MADE_HERE} OR EXISTS (SELECT 1 FROM main.$DAYS)",
            arrayOf(restored, restored)
        )
    }
}
