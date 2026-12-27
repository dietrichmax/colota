/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

package com.Colota.colotaserver.trash

import android.database.sqlite.SQLiteDatabase
import com.Colota.colotaserver.blocks.PointRows
import com.Colota.colotaserver.format.TrashContent
import com.Colota.data.ColotaTables.PHONE_TRASH
import com.Colota.data.ColotaTables.STATE
import com.Colota.data.ColotaTables.TRASH
import com.Colota.data.DatabaseHelper.Companion.TABLE_LOCATIONS
import java.util.UUID

/** The trash entries this phone made of what the user deleted here, kept until the server no longer lists them. */
internal object PhoneTrash {

    // An entry hides only points recorded until the server's clock when it takes it, which can run behind the phone's.
    private const val CLOCK_MARGIN_SECONDS = 300L

    class Unsent(val id: String, val content: String)

    /**
     * Moves the points of [range], first and last second included, to the trash as an entry of their own. Returns how
     * many; the caller has the transaction. A point an import added since the days were marked stays until a later pass
     * hides it by the entry, because moved without a day it would shift the day's upload numbers.
     */
    fun add(db: SQLiteDatabase, kind: String, range: LongRange): Int {
        var zone: String? = null
        val ids = db.rawQuery(
            "SELECT id, time_zone FROM $TABLE_LOCATIONS WHERE timestamp BETWEEN ? AND ? " +
                "AND id <= (SELECT seen_id FROM $STATE) ORDER BY timestamp, id",
            arrayOf(range.first.toString(), range.last.toString())
        ).use { cursor ->
            buildList {
                while (cursor.moveToNext()) {
                    if (isEmpty()) zone = cursor.getString(1)
                    add(cursor.getLong(0))
                }
            }
        }
        if (ids.isEmpty()) return 0
        val entry = UUID.randomUUID().toString()
        val content = TrashContent.json(kind, PointRows.ianaZone(zone), range, ids.size)
        db.execSQL("INSERT INTO $PHONE_TRASH (entry, content) VALUES (?, ?)", arrayOf(entry, content))
        return TrashedPoints.move(db, entry, ids)
    }

    /**
     * Takes over what a list read just now says, where [listed] are its IDs: an entry in it is stored, one that was
     * stored and is gone was restored or deleted for good. Returns the entries the server may not know yet.
     */
    fun settle(db: SQLiteDatabase, listed: Set<String>): Set<String> {
        val unsent = mutableSetOf<String>()
        for ((entry, sent) in entries(db)) {
            when {
                entry in listed -> if (!sent) markSent(db, entry)
                sent -> db.delete(PHONE_TRASH, "entry = ?", arrayOf(entry))
                else -> unsent += entry
            }
        }
        return unsent
    }

    private fun entries(db: SQLiteDatabase): List<Pair<String, Boolean>> =
        db.rawQuery("SELECT entry, sent FROM $PHONE_TRASH", null).use {
            buildList { while (it.moveToNext()) add(it.getString(0) to (it.getInt(1) == 1)) }
        }

    /** The entries to send at [now], oldest first; one whose last point is too new waits. */
    fun unsent(db: SQLiteDatabase, now: Long): List<Unsent> =
        db.rawQuery("SELECT entry, content FROM $PHONE_TRASH WHERE sent = 0 ORDER BY rowid", null).use {
            buildList { while (it.moveToNext()) add(Unsent(it.getString(0), it.getString(1))) }
        }.filter { entry ->
            val last = TrashContent.of(entry.content)?.seconds?.last
            last != null && last + CLOCK_MARGIN_SECONDS <= now
        }

    fun markSent(db: SQLiteDatabase, entry: String) =
        db.execSQL("UPDATE $PHONE_TRASH SET sent = 1 WHERE entry = ?", arrayOf(entry))

    /** Drops the points deleted here for good, for a phone that unpairs. */
    fun dropPoints(db: SQLiteDatabase) =
        db.execSQL("DELETE FROM $TRASH WHERE entry IN (SELECT entry FROM $PHONE_TRASH)")
}
