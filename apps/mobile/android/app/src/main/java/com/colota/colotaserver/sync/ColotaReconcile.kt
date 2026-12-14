/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

package com.Colota.colotaserver.sync

import android.database.sqlite.SQLiteDatabase
import com.Colota.colotaserver.Answer
import com.Colota.colotaserver.ColotaApi
import com.Colota.colotaserver.blocks.DaySealer
import com.Colota.colotaserver.format.BlockHeader
import com.Colota.colotaserver.format.BlockPoint
import com.Colota.colotaserver.takeover.HistoryCheck
import com.Colota.colotaserver.takeover.HistoryMismatch
import com.Colota.colotaserver.trash.TrashPurge
import com.Colota.data.ColotaTables.BLOCKS
import com.Colota.data.ColotaTables.DAYS
import com.Colota.data.ColotaTables.STORED
import com.Colota.data.DatabaseHelper
import com.Colota.data.inTransaction
import com.Colota.util.AppLogger
import java.util.concurrent.locks.ReentrantLock
import kotlin.concurrent.withLock

/**
 * After the server restored a backup, which put its blocks back as they were then, makes this phone's record of what
 * the server holds the server's again, day by day, so the next blocks replace what the server has and every point the
 * phone sends goes up again. Runs once per restore ID; a day the restore brought back in a series the phone no longer
 * seals, as after a trash purge, is deleted and sealed again through [TrashPurge.REBUILD].
 */
internal class ColotaReconcile(private val dbHelper: DatabaseHelper, private val pass: ReentrantLock) {

    companion object {
        private const val TAG = "ColotaReconcile"
    }

    private class Opened(val hash: String, val header: BlockHeader, val points: List<BlockPoint>)

    /**
     * Compares the days when the server's restore ID isn't the one kept, the caller holding the send lock, and keeps
     * the new ID once every day matches. Answers the first answer other than Ok; throws [HistoryMismatch] for a block
     * that doesn't check out, once the other days are compared.
     */
    suspend fun run(api: ColotaApi, account: SyncAccount, blockKey: ByteArray): Answer<Unit> {
        val info = when (val answer = api.account()) {
            is Answer.Ok -> answer.value
            is Answer.Refused -> return answer
            is Answer.RateLimited -> return answer
            is Answer.Retry -> return answer
        }
        val (kept, purging) = locked { ColotaState.restoreId(it) to TrashPurge.underWay(it) }
        if (info.restoreId == kept || purging) return Answer.Ok(Unit)

        val server = HashMap<Int, Set<String>>()
        val first = info.firstDay
        val last = info.lastDay
        if (first != null && last != null) {
            val listed = api.eachDay(first, last, blocks = false) { day ->
                val own = day.inventory.filter { it.device == account.device }.map { it.hash }.toSet()
                if (own.isNotEmpty()) server[day.day] = own
            }
            if (listed !is Answer.Ok) return listed
        }
        val local = locked { localBlocks(it) }
        val differing = (server.keys + local.keys).filter { day ->
            server[day].orEmpty() != local[day].orEmpty().filterValues { it }.keys
        }
        // Blocks the phone doesn't know are read for their kind and points; the rest it has in its own rows.
        val unknown = differing.filter { day -> server[day].orEmpty().any { it !in local[day].orEmpty() } }
        if (differing.isNotEmpty()) AppLogger.i(TAG, "${differing.size} days differ from the server's")
        for (day in differing - unknown.toSet()) ifMine(account) { adopt(it, day, server[day].orEmpty(), emptyList()) }

        val check = HistoryCheck(account.account, blockKey)
        var rebuilds = false
        var mismatch: HistoryMismatch? = null
        for (run in TrashPurge.runs(unknown.sorted())) {
            val read = api.eachDay(run.first, run.last, blocks = true) { day ->
                val opened = mutableListOf<Opened>()
                try {
                    check.blocks(day) { entry, header, points -> opened += Opened(entry.hash, header, points) }
                } catch (e: HistoryMismatch) {
                    mismatch = e
                    return@eachDay
                }
                rebuilds = ifMine(account) { reconcile(it, account, day.day, opened) } == true || rebuilds
            }
            if (read !is Answer.Ok) return read
        }
        mismatch?.let { throw it }
        // A rebuild changes the days once its purge ran, which the next compare checks before the ID is kept.
        if (!rebuilds) ifMine(account) { ColotaState.keepRestoreId(it, info.restoreId) }
        return Answer.Ok(Unit)
    }

    /**
     * Takes the server's blocks of [day] as this phone's, or rebuilds the day when the server holds points of this
     * phone in a series it doesn't seal. Returns whether it rebuilds.
     */
    private fun reconcile(db: SQLiteDatabase, account: SyncAccount, day: Int, opened: List<Opened>): Boolean {
        val own = opened.filter { it.header.device == account.device }
        val known = series(db, day)
        if (own.none { it.header.kind != BlockHeader.SUMMARY && it.header.series !in known }) {
            adopt(db, day, own.map { it.hash }.toSet(), own)
            return false
        }
        AppLogger.w(TAG, "Day $day holds a series this phone doesn't seal, so it is deleted and sealed again")
        TrashPurge.rebuild(db, day, opened.filter { it.header.kind != BlockHeader.SUMMARY }.flatMap { it.points })
        return true
    }

    /**
     * Makes [server], the hashes of this phone's blocks the server holds for [day], the day's blocks here: drops the
     * others, marks those still pending as stored and inserts the ones in [opened], then plans the day again with a
     * `day` block that replaces them, so a point changed since the backup goes up too.
     */
    private fun adopt(db: SQLiteDatabase, day: Int, server: Set<String>, opened: List<Opened>) = db.inTransaction {
        val local = localBlocks(db, day)[day].orEmpty()
        for ((hash, stored) in local) {
            when {
                hash !in server -> db.delete(BLOCKS, "hash = ?", arrayOf(hash))
                !stored -> db.execSQL("UPDATE $BLOCKS SET state = $STORED, bytes = NULL WHERE hash = ?", arrayOf(hash))
            }
        }
        for (block in opened.filter { it.hash !in local }) {
            val header = block.header
            DaySealer.insertBlock(
                db, block.hash, day, header.series, header.first, header.last, block.points.size, header.kind,
                header.replaces, bytes = null
            )
        }
        db.execSQL(
            "UPDATE $DAYS SET dirty = 1, edits = edits + 1, refused = NULL, refused_at = NULL WHERE day = ?",
            arrayOf(day)
        )
    }

    /** Each day's blocks here, or only [day]'s, by hash with whether the server holds it. */
    private fun localBlocks(db: SQLiteDatabase, day: Int? = null): Map<Int, Map<String, Boolean>> {
        val blocks = HashMap<Int, HashMap<String, Boolean>>()
        val where = if (day == null) "" else " WHERE day = $day"
        db.rawQuery("SELECT day, hash, state FROM $BLOCKS$where", null).use {
            while (it.moveToNext()) blocks.getOrPut(it.getInt(0)) { HashMap() }[it.getString(1)] = it.getInt(2) == STORED
        }
        return blocks
    }

    /** The series of [day]'s blocks here and of its row. */
    private fun series(db: SQLiteDatabase, day: Int): Set<String> = db.rawQuery(
        "SELECT series FROM $BLOCKS WHERE day = ? UNION SELECT series FROM $DAYS WHERE day = ?",
        arrayOf(day.toString(), day.toString())
    ).use { buildSet { while (it.moveToNext()) add(it.getString(0)) } }

    /** [block] under the pass lock while the sync state is still [account]'s, so a phone that unpaired keeps nothing. */
    private fun <T> ifMine(account: SyncAccount, block: (SQLiteDatabase) -> T): T? = locked { db ->
        val state = ColotaState.account(db)
        if (state?.account == account.account && state.device == account.device) block(db) else null
    }

    private fun <T> locked(block: (SQLiteDatabase) -> T): T = pass.withLock {
        dbHelper.requireNotRestoring()
        block(dbHelper.writableDatabase)
    }
}
