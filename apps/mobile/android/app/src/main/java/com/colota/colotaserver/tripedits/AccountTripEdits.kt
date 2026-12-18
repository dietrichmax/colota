/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

package com.Colota.colotaserver.tripedits

import android.content.Context
import com.Colota.colotaserver.Answer
import com.Colota.colotaserver.ColotaApi
import com.Colota.colotaserver.format.ColotaObjects
import com.Colota.colotaserver.format.ListEdit
import com.Colota.colotaserver.format.TripEditList
import com.Colota.colotaserver.keys.ColotaKeys
import com.Colota.colotaserver.sync.ColotaState
import com.Colota.data.ColotaTables
import com.Colota.data.DatabaseHelper
import com.Colota.data.DatabaseHelper.Companion.TABLE_BOUNDARY_OVERRIDES
import com.Colota.data.inTransaction
import com.Colota.util.AppLogger
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlin.coroutines.cancellation.CancellationException

/**
 * Syncs the account's trip edits with `trip_boundary_overrides`, where per boundary the edit made last counts. The
 * phone writes its own edits into the list only where the list holds their boundary; the rest go up in its blocks.
 */
class AccountTripEdits(private val dbHelper: DatabaseHelper, private val keys: ColotaKeys) {

    companion object {
        private const val TAG = "AccountTripEdits"

        fun of(context: Context) =
            AccountTripEdits(DatabaseHelper.getInstance(context), ColotaKeys.getInstance(context))
    }

    /**
     * Takes the list's newer edits and stores the phone's newer ones on the version it read, so a 409 leaves them for
     * the next pass. Never throws but a cancel.
     */
    suspend fun sync(client: ColotaApi) {
        try {
            val blockKey = withContext(Dispatchers.IO) { blockKey() } ?: return
            val stored = when (val answer = client.tripEdits()) {
                is Answer.Ok -> answer.value
                else -> {
                    AppLogger.w(TAG, "Trip edits not read: $answer")
                    return
                }
            }
            val text = stored.sealed?.let { ColotaObjects.openTripEdits(it, blockKey) ?: return unreadable() }
            val list = TripEditList.of(text) ?: return unreadable()
            val newer = withContext(Dispatchers.IO) { take(list.edits) }
            if (newer.isEmpty()) return
            val sealed = ColotaObjects.sealTripEdits(list.with(newer).text(), blockKey)
            val answer = client.storeTripEdits(stored.version, sealed)
            if (answer !is Answer.Ok) AppLogger.w(TAG, "Trip edits not stored: $answer")
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            AppLogger.e(TAG, "Syncing the trip edits failed", e)
        }
    }

    private fun unreadable() = AppLogger.w(TAG, "The trip edits don't open as a list")

    /**
     * Keeps the list's newer edits as overrides stamped with their `at` and marks their days to seal again. Returns the
     * phone's newer edits where they differ from the list's.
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
            }
        }
    }

    private fun blockKey(): ByteArray? {
        val account = ColotaState.account(dbHelper.readableDatabase)?.takeIf { it.registered } ?: return null
        return keys.blockKey(account.keyCheck)
    }
}
