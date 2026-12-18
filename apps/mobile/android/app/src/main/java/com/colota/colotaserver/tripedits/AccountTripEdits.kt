/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

package com.Colota.colotaserver.tripedits

import android.content.Context
import android.database.sqlite.SQLiteDatabase
import com.Colota.colotaserver.Answer
import com.Colota.colotaserver.ColotaApi
import com.Colota.colotaserver.StoredList
import com.Colota.colotaserver.format.ColotaObjects
import com.Colota.colotaserver.format.ListEdit
import com.Colota.colotaserver.format.TripEditList
import com.Colota.colotaserver.keys.ColotaKeys
import com.Colota.colotaserver.sync.ColotaState
import com.Colota.data.ColotaTables
import com.Colota.data.DatabaseHelper
import com.Colota.data.DatabaseHelper.Companion.TABLE_BOUNDARY_OVERRIDES
import com.Colota.data.DatabaseHelper.Companion.TABLE_LOCATIONS
import com.Colota.data.inTransaction
import com.Colota.util.AppLogger
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlin.coroutines.cancellation.CancellationException

/**
 * Syncs the account's trip edits with `trip_boundary_overrides`, where per boundary the edit made last counts. The
 * phone writes its own edits into the list where the list holds their boundary and where its blocks can't carry them,
 * on points taken from the account's history; the rest go up in its blocks.
 */
class AccountTripEdits(private val dbHelper: DatabaseHelper, private val keys: ColotaKeys) {

    companion object {
        private const val TAG = "AccountTripEdits"

        fun of(context: Context) =
            AccountTripEdits(DatabaseHelper.getInstance(context), ColotaKeys.getInstance(context))
    }

    /** The list as last read or stored and the hash of its sealed bytes, null before the first write. */
    private class Known(val version: Long, val hash: String?, val list: TripEditList)

    @Volatile private var known: Known? = null

    /**
     * Takes the list's newer edits and stores the phone's newer ones on the version it read, so a 409 leaves them for
     * the next pass. Never throws but a cancel.
     */
    suspend fun sync(client: ColotaApi) {
        try {
            val blockKey = withContext(Dispatchers.IO) { blockKey() } ?: return
            val held = known
            val read = when (val answer = client.tripEdits(held?.hash)) {
                is Answer.Ok -> answer.value?.let { open(it, blockKey) ?: return unreadable() } ?: held ?: return
                else -> {
                    AppLogger.w(TAG, "Trip edits not read: $answer")
                    return
                }
            }
            known = read
            val newer = withContext(Dispatchers.IO) { take(read.list.edits) }
            if (newer.isEmpty()) return
            val list = read.list.with(newer)
            val sealed = ColotaObjects.sealTripEdits(list.text(), blockKey)
            when (val answer = client.storeTripEdits(read.version, sealed)) {
                is Answer.Ok -> known = Known(answer.value, ColotaObjects.hash(sealed), list)
                else -> AppLogger.w(TAG, "Trip edits not stored: $answer")
            }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            AppLogger.e(TAG, "Syncing the trip edits failed", e)
        }
    }

    private fun open(stored: StoredList, blockKey: ByteArray): Known? {
        val text = stored.sealed?.let { ColotaObjects.openTripEdits(it, blockKey) ?: return null }
        return TripEditList.of(text)?.let { Known(stored.version, stored.sealed?.let(ColotaObjects::hash), it) }
    }

    private fun unreadable() = AppLogger.w(TAG, "The trip edits don't open as a list")

    /**
     * Keeps the list's newer edits as overrides stamped with their `at` and marks their days to seal again. Returns the
     * phone's newer edits where they differ from the list's, and its own edits of history points whose boundary the
     * list doesn't hold.
     */
    private fun take(edits: List<ListEdit>): List<ListEdit> {
        dbHelper.requireNotRestoring()
        val db = dbHelper.writableDatabase
        return db.inTransaction {
            edits.mapNotNull { edit ->
                val held = db.rawQuery(
                    "SELECT action, created_at FROM $TABLE_BOUNDARY_OVERRIDES " +
                        "WHERE before_timestamp = ? AND after_timestamp = ?",
                    arrayOf(edit.before.toString(), edit.after.toString())
                ).use { if (it.moveToFirst()) it.getInt(0) to it.getLong(1) else null }
                val action = held?.first ?: TripEditList.RULE
                when {
                    action == edit.action -> null
                    held != null && held.second > edit.at -> edit.copy(action = action, at = held.second)
                    else -> {
                        if (edit.action == TripEditList.RULE) {
                            db.execSQL(
                                "DELETE FROM $TABLE_BOUNDARY_OVERRIDES " +
                                    "WHERE before_timestamp = ? AND after_timestamp = ?",
                                arrayOf(edit.before, edit.after)
                            )
                        } else {
                            db.execSQL(
                                "INSERT OR REPLACE INTO $TABLE_BOUNDARY_OVERRIDES " +
                                    "(before_timestamp, after_timestamp, action, created_at) VALUES (?, ?, ?, ?)",
                                arrayOf<Any>(edit.before, edit.after, edit.action, edit.at)
                            )
                        }
                        db.execSQL(ColotaTables.MARK_TRIP_EDITED, arrayOf(edit.after))
                        null
                    }
                }
            } + historyEdits(db, edits.map { it.before to it.after }.toSet())
        }
    }

    /**
     * Edits made here whose point after the boundary came from the account's history. A block's are stamped 0, and one
     * before 2000 readers skip, so it would go into the list on every pass.
     */
    private fun historyEdits(db: SQLiteDatabase, listed: Set<Pair<Long, Long>>): List<ListEdit> = db.rawQuery(
        "SELECT before_timestamp, after_timestamp, action, created_at FROM $TABLE_BOUNDARY_OVERRIDES o " +
            "WHERE created_at >= ${TripEditList.YEAR_2000} AND EXISTS (SELECT 1 FROM $TABLE_LOCATIONS l " +
            "JOIN ${ColotaTables.HISTORY} h ON h.id = l.id WHERE l.timestamp = o.after_timestamp)",
        null
    ).use { cursor ->
        buildList {
            while (cursor.moveToNext()) {
                val edit = ListEdit(cursor.getLong(0), cursor.getLong(1), cursor.getInt(2), cursor.getLong(3))
                if ((edit.before to edit.after) !in listed) add(edit)
            }
        }
    }

    private fun blockKey(): ByteArray? {
        val account = ColotaState.account(dbHelper.readableDatabase)?.takeIf { it.registered } ?: return null
        return keys.blockKey(account.keyCheck)
    }
}
