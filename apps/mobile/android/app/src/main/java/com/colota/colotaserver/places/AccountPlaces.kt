/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

package com.Colota.colotaserver.places

import android.content.Context
import android.database.sqlite.SQLiteDatabase
import com.Colota.colotaserver.Answer
import com.Colota.colotaserver.ColotaApi
import com.Colota.colotaserver.format.ColotaObjects
import com.Colota.colotaserver.keys.ColotaKeys
import com.Colota.colotaserver.sync.ColotaState
import com.Colota.data.ColotaTables.PLACES
import com.Colota.data.ColotaTables.STATE
import com.Colota.data.DatabaseHelper
import com.Colota.data.inTransaction
import com.Colota.data.readPlaces
import com.Colota.util.AppLogger
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlin.coroutines.cancellation.CancellationException

/** The list the server held at [version] when this phone last synced, null before the first write. */
class SyncedPlaces(val version: Long, val list: String?, val behind: Boolean)

/** The account's places list as the server holds it now, opened, beside the one this phone synced last. */
class PulledPlaces(val version: Long, val list: String?, val synced: SyncedPlaces)

/** The server's list doesn't open under the account's block key, so nothing may be written over it. */
class UnreadablePlaces : Exception("The places list doesn't open")

/**
 * The account's places list, which only the phone recording to the account writes, since only it holds the block key.
 * JS merges the lists (`utils/placeSync.ts`); [push] only sends a change made on the phone while the server still holds
 * the list it was made on.
 */
class AccountPlaces(private val dbHelper: DatabaseHelper, private val keys: ColotaKeys) {

    companion object {
        private const val TAG = "AccountPlaces"

        fun of(context: Context) = AccountPlaces(DatabaseHelper.getInstance(context), ColotaKeys.getInstance(context))
    }

    /** The server's list and the synced one, or null unless this phone records to the account and holds its key. */
    suspend fun pull(client: ColotaApi): Answer<PulledPlaces>? {
        // The synced list before the server's, so it is never newer than the list it goes with.
        val (blockKey, synced) = withContext(Dispatchers.IO) { blockKey()?.let { it to synced() } } ?: return null
        val stored = when (val answer = client.places()) {
            is Answer.Ok -> answer.value
            is Answer.Refused -> return answer
            is Answer.RateLimited -> return answer
            is Answer.Retry -> return answer
        }
        val list = stored.sealed?.let { ColotaObjects.openPlaces(it, blockKey) ?: throw UnreadablePlaces() }
        return Answer.Ok(PulledPlaces(stored.version, list, synced))
    }

    /** Stores [list] on the server's list read at [version]; null like [pull]. Refused(409) when another came since. */
    suspend fun store(client: ColotaApi, version: Long, list: String): Answer<Long>? {
        val blockKey = withContext(Dispatchers.IO) { blockKey() } ?: return null
        return client.storePlaces(version, ColotaObjects.sealPlaces(list, blockKey))
    }

    /** Keeps [list] as the one the server holds at [version]; nothing without a sync state. */
    fun keep(version: Long, list: String) = write { db ->
        db.execSQL("UPDATE $PLACES SET version = ?, list = ?, behind = 0", arrayOf<Any>(version, list))
    }

    /**
     * One sync pass: sends the phone's list when it changed since the last sync and the server is still at that
     * version. When another writer stored a list since, it waits for JS to merge both. Never throws but a cancel.
     */
    suspend fun push(client: ColotaApi) {
        try {
            val (blockKey, list, synced) = withContext(Dispatchers.IO) { pending() } ?: return
            when (val answer = client.storePlaces(synced.version, ColotaObjects.sealPlaces(list, blockKey))) {
                is Answer.Ok -> withContext(Dispatchers.IO) { keepOver(synced.version, answer.value, list) }
                is Answer.Refused -> if (answer.status == 409) {
                    withContext(Dispatchers.IO) { markBehind(synced.version) }
                } else {
                    AppLogger.w(TAG, "Places not stored: $answer")
                }
                else -> AppLogger.w(TAG, "Places not stored: $answer")
            }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            AppLogger.e(TAG, "Storing the places failed", e)
        }
    }

    fun synced(): SyncedPlaces =
        dbHelper.readableDatabase.rawQuery("SELECT version, list, behind FROM $PLACES", null).use {
            if (!it.moveToFirst()) return SyncedPlaces(0, null, false)
            SyncedPlaces(it.getLong(0), if (it.isNull(1)) null else it.getString(1), it.getInt(2) == 1)
        }

    private fun pending(): Triple<ByteArray, String, SyncedPlaces>? {
        val blockKey = blockKey() ?: return null
        // The synced list first: a JS sync landing between the two reads then makes the push a 409, never a revert.
        val synced = synced()
        if (synced.behind) return null
        val list = dbHelper.readPlaces()?.takeIf { it != synced.list } ?: return null
        return Triple(blockKey, list, synced)
    }

    // Only over the list the push was made on, so a slow answer never replaces a newer sync from JS.
    private fun keepOver(pushedOn: Long, version: Long, list: String) = write { db ->
        db.execSQL(
            "UPDATE $PLACES SET version = ?, list = ?, behind = 0 WHERE version = ?",
            arrayOf<Any>(version, list, pushedOn)
        )
    }

    private fun markBehind(version: Long) = write { db ->
        db.execSQL("UPDATE $PLACES SET behind = 1 WHERE version = ?", arrayOf<Any>(version))
    }

    /** [change] on the row, made first at version 0 with no list; nothing without a sync state, as after unpairing. */
    private fun write(change: (SQLiteDatabase) -> Unit) {
        dbHelper.requireNotRestoring()
        val db = dbHelper.writableDatabase
        db.inTransaction {
            db.execSQL(
                "INSERT OR IGNORE INTO $PLACES (id, version, list, behind) " +
                    "SELECT 1, 0, NULL, 0 WHERE EXISTS (SELECT 1 FROM $STATE)"
            )
            change(db)
        }
    }

    private fun blockKey(): ByteArray? {
        val account = ColotaState.account(dbHelper.readableDatabase)?.takeIf { it.registered } ?: return null
        return keys.blockKey(account.keyCheck)
    }
}
