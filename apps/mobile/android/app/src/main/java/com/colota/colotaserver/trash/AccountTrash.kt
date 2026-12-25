/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

package com.Colota.colotaserver.trash

import android.database.sqlite.SQLiteDatabase
import com.Colota.colotaserver.Answer
import com.Colota.colotaserver.ColotaApi
import com.Colota.colotaserver.StoredTrash
import com.Colota.colotaserver.TrashList
import com.Colota.colotaserver.blocks.NewPointDays
import com.Colota.colotaserver.blocks.PointRows
import com.Colota.colotaserver.format.ColotaObjects
import com.Colota.colotaserver.sync.ColotaState
import com.Colota.colotaserver.sync.SyncAccount
import com.Colota.data.DatabaseHelper
import com.Colota.data.inTransaction
import com.Colota.util.AppLogger
import java.util.concurrent.locks.ReentrantLock
import kotlin.concurrent.withLock

/**
 * The account's trash on this phone. A pass reads the list, moves points by it, sends the entries made here and deletes
 * what is due for good ([TrashPurge]). [run] is never called twice at once: a list read before another pass sent an
 * entry would make that entry look restored.
 */
internal class AccountTrash(
    private val dbHelper: DatabaseHelper,
    private val pass: ReentrantLock,
    private val blockKey: (SyncAccount) -> ByteArray?
) {

    companion object {
        private const val TAG = "AccountTrash"
    }

    private val purger = TrashPurge(dbHelper, pass)

    /** The trash as last read, which a 304 stands for. */
    @Volatile private var list: TrashList? = null

    /**
     * Moves the points of each of [ranges], Unix seconds with both ends included, to the trash as an entry of their
     * own, which the next pass sends; [kind] is `trip` or `point`. Returns how many points moved.
     */
    fun move(kind: String, ranges: List<LongRange>): Int = pass.withLock {
        dbHelper.requireNotRestoring()
        val db = dbHelper.writableDatabase
        check(ColotaState.account(db)?.switchPending == false) { "This phone doesn't record for an account" }
        // Only points in `locations` get a day; trashed without one, they would never be sent nor could be restored.
        NewPointDays.mark(db, PointRows.newestId(db))
        db.inTransaction { ranges.sumOf { PhoneTrash.add(db, kind, it) } }
    }

    /**
     * One pass. It sends and deletes only once this phone seals for the account. A refused entry, as by a full trash,
     * stays hidden here and is sent again with the next pass, but what is due still goes, which makes room.
     */
    suspend fun run(api: ColotaApi, now: () -> Long): Answer<Unit> {
        val held = list
        val read = when (val answer = api.trash(held?.tag)) {
            is Answer.Ok -> answer.value ?: held ?: return Answer.Ok(Unit)
            is Answer.Refused -> return answer
            is Answer.RateLimited -> return answer
            is Answer.Retry -> return answer
        }
        list = read
        val moved = apply(read.entries)
        if (moved > 0) AppLogger.i(TAG, "$moved points moved")
        val account = ColotaState.account(dbHelper.readableDatabase)?.takeIf { it.ready } ?: return Answer.Ok(Unit)
        val key = blockKey(account) ?: return Answer.Ok(Unit)
        val sent = send(api, key, now())
        if (sent is Answer.RateLimited || sent is Answer.Retry) return sent
        val purged = purger.run(api, account, key, read.entries, now)
        return if (purged is Answer.Ok) sent else purged
    }

    /**
     * Hides the points of the account's [trash] on this phone and brings back those of entries it no longer lists, but
     * for entries made here that the server may not know yet. Returns how many points moved. Does nothing without a
     * sync state or its block key.
     */
    fun apply(trash: List<StoredTrash>): Int = pass.withLock {
        dbHelper.requireNotRestoring()
        val db = dbHelper.writableDatabase
        val key = ColotaState.account(db)?.let(blockKey) ?: return@withLock 0
        val entries = trash.mapNotNull { TrashEntry.open(it, key) }
        val listed = trash.map { it.id }.toSet()
        db.inTransaction { TrashedPoints.apply(db, listed + PhoneTrash.settle(db, listed), entries) }
    }

    /** Sends the entries made here, up to the first the server doesn't take. */
    private suspend fun send(api: ColotaApi, key: ByteArray, now: Long): Answer<Unit> {
        for (entry in locked { PhoneTrash.unsent(it, now) }) {
            val answer = api.moveToTrash(entry.id, ColotaObjects.sealTrash(entry.id, entry.content, key))
            if (answer !is Answer.Ok) return answer
            locked { PhoneTrash.markSent(it, entry.id) }
        }
        return Answer.Ok(Unit)
    }

    private fun <T> locked(block: (SQLiteDatabase) -> T): T = pass.withLock {
        dbHelper.requireNotRestoring()
        block(dbHelper.writableDatabase)
    }
}
