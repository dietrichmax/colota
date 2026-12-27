/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

package com.Colota.colotaserver.trash

import android.database.sqlite.SQLiteDatabase
import com.Colota.colotaserver.Answer
import com.Colota.colotaserver.ColotaApi
import com.Colota.colotaserver.StoredTrash
import com.Colota.colotaserver.blocks.DayBlocks
import com.Colota.colotaserver.blocks.DayBlocks.SECONDS_PER_DAY
import com.Colota.colotaserver.blocks.DaySealer
import com.Colota.colotaserver.blocks.NextBlock
import com.Colota.colotaserver.blocks.PointRows
import com.Colota.colotaserver.format.BlockHeader
import com.Colota.colotaserver.format.BlockPoint
import com.Colota.colotaserver.format.BlockPoints
import com.Colota.colotaserver.format.ColotaObjects
import com.Colota.colotaserver.sync.SyncAccount
import com.Colota.colotaserver.takeover.HistoryCheck
import com.Colota.data.ColotaTables.BLOCKS
import com.Colota.data.ColotaTables.DAYS
import com.Colota.data.ColotaTables.FIRST_DAY
import com.Colota.data.ColotaTables.OWN
import com.Colota.data.ColotaTables.PENDING
import com.Colota.data.ColotaTables.PURGE
import com.Colota.data.ColotaTables.PURGE_DAYS
import com.Colota.data.ColotaTables.STATE
import com.Colota.data.ColotaTables.TRASH
import com.Colota.data.DatabaseHelper
import com.Colota.data.DatabaseHelper.Companion.TABLE_LOCATIONS
import com.Colota.data.inTransaction
import com.Colota.util.AppLogger
import java.time.ZoneId
import java.util.concurrent.locks.ReentrantLock
import kotlin.concurrent.withLock

/**
 * Deletes a due trash entry for good, one at a time and across passes: reads back the UTC days its points can lie in,
 * keeps the points of those days that aren't the entry's and that the phone doesn't send itself, deletes every day
 * that held one of the entry's points, seals the kept points again into one block per day in a series of their own,
 * lets the day's own points go up again with the next sync and ends the entry. Each step is written before the next
 * request, so a crash or a lost answer repeats the step and loses nothing. A [REBUILD] does the same for days a server
 * restore brought back in a series the phone no longer seals, without an entry to end. A due entry that doesn't open
 * ends without deleting anything, or it would stay forever.
 */
internal class TrashPurge(private val dbHelper: DatabaseHelper, private val pass: ReentrantLock) {

    companion object {
        private const val TAG = "TrashPurge"

        /** The entry of a purge that only deletes and seals its days again, with no trash entry to end. */
        const val REBUILD = "rebuild"

        /** Whether a purge read its days and deletes them, so comparing them now would undo its work. */
        fun underWay(db: SQLiteDatabase): Boolean =
            db.rawQuery("SELECT 1 FROM $PURGE WHERE read = 1", null).use { it.moveToFirst() }

        /**
         * Lets the next purge delete [day] on the server and seal it again, keeping [points] but those the phone sends
         * itself, as a purge keeps a day; the caller waits while a purge is [underWay].
         */
        fun rebuild(db: SQLiteDatabase, day: Int, points: List<BlockPoint>) = db.inTransaction {
            // A purge that hasn't read its days deleted nothing yet and starts again once its entry is due again.
            db.execSQL("DELETE FROM $PURGE_DAYS WHERE NOT EXISTS (SELECT 1 FROM $PURGE WHERE read = 1)")
            db.execSQL("DELETE FROM $PURGE WHERE read = 0")
            keepDay(db, day, points)
            db.execSQL("INSERT OR IGNORE INTO $PURGE (entry, read) VALUES (?, 1)", arrayOf(REBUILD))
        }

        /** The runs of consecutive days in [days], which are sorted. */
        fun runs(days: List<Int>): List<IntRange> = buildList {
            for (day in days) {
                val last = lastOrNull()
                if (last != null && last.last + 1 == day) set(size - 1, last.first..day) else add(day..day)
            }
        }

        private fun keepDay(db: SQLiteDatabase, day: Int, points: List<BlockPoint>) {
            // The phone sends its own points of the day again by itself.
            val own = PointRows.held(db, day, own = true)
            val kept = points
                .filterNot { PointRows.Held(day * SECONDS_PER_DAY + it.time, it.lat, it.lon) in own }
                .sortedBy { it.time }
                .mapIndexed { index, point -> point.copy(upload = index + 1) }
            db.execSQL(
                "INSERT OR REPLACE INTO $PURGE_DAYS (day, points) VALUES (?, ?)",
                arrayOf<Any>(day, BlockPoints.encode(kept))
            )
        }
    }

    private class Purge(val entry: String, val read: Boolean)

    /** One step or more of the entry under way, or of the first due one of [trash] whose points are all sent. */
    suspend fun run(
        api: ColotaApi,
        account: SyncAccount,
        blockKey: ByteArray,
        trash: List<StoredTrash>,
        now: () -> Long
    ): Answer<Unit> {
        val purge = locked { current(it) }
        if (purge?.read == true) return delete(api, account, blockKey, purge.entry, now)
        // Days kept by a purge that deleted nothing yet are read again.
        locked { finish(it) }
        for (due in trash.filter { it.due }) {
            val entry = TrashEntry.open(due, blockKey)
            if (entry == null) {
                AppLogger.w(TAG, "A due trash entry doesn't open, ending it without deleting")
                return api.endTrash(due.id)
            }
            if (locked { TrashedPoints.waiting(it, entry) || unsent(it, window(entry, now)) }) continue
            locked { it.execSQL("INSERT INTO $PURGE (entry, read) VALUES (?, 0)", arrayOf(entry.id)) }
            return read(api, account, blockKey, entry, now)
        }
        return Answer.Ok(Unit)
    }

    private suspend fun read(
        api: ColotaApi,
        account: SyncAccount,
        blockKey: ByteArray,
        entry: TrashEntry,
        now: () -> Long
    ): Answer<Unit> {
        val check = HistoryCheck(account.account, blockKey)
        val window = window(entry, now)
        if (!window.isEmpty()) {
            val answer = api.eachDay(window.first, window.last) { day ->
                val points = mutableListOf<BlockPoint>()
                check.day(day) { points += it }
                keep(entry, day.day, points)
            }
            if (answer !is Answer.Ok) return answer
        }
        locked { db ->
            db.inTransaction {
                db.execSQL("UPDATE $PURGE SET read = 1")
                TrashedPoints.drop(db, entry.id)
            }
        }
        return delete(api, account, blockKey, entry.id, now)
    }

    /** Keeps what [day] must hold again once it is deleted, if the server holds a point of [entry] there. */
    private fun keep(entry: TrashEntry, day: Int, points: List<BlockPoint>) {
        val zones = HashMap<String, ZoneId>()
        fun trashed(point: BlockPoint) =
            entry.hides(day * SECONDS_PER_DAY + point.time, zones.getOrPut(point.zone) {
                TrashedPoints.zoneOf(point.zone)
            })
        if (points.none(::trashed)) return
        locked { keepDay(it, day, points.filterNot(::trashed)) }
    }

    /** Deletes the days still to delete, a run of consecutive days per request, then ends the entry. */
    private suspend fun delete(
        api: ColotaApi,
        account: SyncAccount,
        blockKey: ByteArray,
        entry: String,
        now: () -> Long
    ): Answer<Unit> {
        for (run in runs(locked { days(it) })) {
            when (val answer = api.delete(run.first, run.last)) {
                is Answer.Ok -> locked { reset(it, account, blockKey, run, answer.value, now()) }
                is Answer.Refused -> {
                    // Nothing of this run was deleted; the entry stays due and is read again next time.
                    locked { finish(it) }
                    return answer
                }
                is Answer.RateLimited -> return answer
                is Answer.Retry -> return answer
            }
        }
        if (entry == REBUILD) return Answer.Ok(Unit).also { locked { finish(it) } }
        // No block holds the entry's points any more, so ending it shows none of them.
        return when (val answer = api.endTrash(entry)) {
            is Answer.Ok -> Answer.Ok(Unit).also { locked { finish(it, entry) } }
            // 404: a lost answer ended it already.
            is Answer.Refused -> answer.also { locked { finish(it, entry) } }
            is Answer.RateLimited -> answer
            is Answer.Retry -> answer
        }
    }

    /**
     * After the server deleted [days] at [deletedAt]: forgets their blocks, starts each day again with a new series
     * sealed at [deletedAt] or later and seals its kept points into a block of their own.
     */
    private fun reset(
        db: SQLiteDatabase,
        account: SyncAccount,
        blockKey: ByteArray,
        days: IntRange,
        deletedAt: Long,
        now: Long
    ) =
        db.inTransaction {
            for (day in days) {
                val kept = db.rawQuery("SELECT points FROM $PURGE_DAYS WHERE day = ?", arrayOf(day.toString()))
                    .use { it.moveToFirst(); BlockPoints.decode(it.getBlob(0)) }
                for (table in listOf(BLOCKS, DAYS)) db.delete(table, "day = ?", arrayOf(day.toString()))
                db.execSQL(
                    "INSERT INTO $DAYS (day, series, upload_base, dirty, over, edits, not_before) " +
                        "SELECT ?, ?, COALESCE(MIN(id) - 1, (SELECT seen_id FROM $STATE)), 1, 0, 0, ? " +
                        "FROM (SELECT id, timestamp FROM $TABLE_LOCATIONS UNION ALL " +
                        "SELECT id, timestamp FROM $TRASH) WHERE timestamp >= ? AND timestamp < ? AND $OWN",
                    arrayOf<Any>(
                        day, ColotaObjects.newId(), deletedAt, day * SECONDS_PER_DAY, (day + 1) * SECONDS_PER_DAY
                    )
                )
                if (kept.isNotEmpty()) sealKept(db, account, blockKey, day, kept, maxOf(now, deletedAt))
                db.delete(PURGE_DAYS, "day = ?", arrayOf(day.toString()))
            }
        }

    /** A series of its own, so no block of the day's series ever replaces these points. */
    private fun sealKept(
        db: SQLiteDatabase,
        account: SyncAccount,
        blockKey: ByteArray,
        day: Int,
        kept: List<BlockPoint>,
        at: Long
    ) {
        val series = ColotaObjects.newId()
        val next = NextBlock(BlockHeader.SYNC, kept, emptyList())
        DaySealer.saveBlock(db, day, series, next, DayBlocks.seal(next, account, series, day, blockKey, at))
    }

    /** The UTC days a point of [entry] can lie in, within the server's range. */
    private fun window(entry: TrashEntry, now: () -> Long): IntRange =
        maxOf(entry.seconds.first / SECONDS_PER_DAY, FIRST_DAY.toLong()).toInt()..
            minOf(entry.seconds.last / SECONDS_PER_DAY, now() / SECONDS_PER_DAY + 1).toInt()

    /** A sealed block the server doesn't hold yet can carry a point of the entry, which reading back wouldn't see. */
    private fun unsent(db: SQLiteDatabase, days: IntRange): Boolean = db.rawQuery(
        "SELECT 1 FROM $BLOCKS WHERE state = $PENDING AND day BETWEEN ? AND ? LIMIT 1",
        arrayOf(days.first.toString(), days.last.toString())
    ).use { it.moveToFirst() }

    private fun current(db: SQLiteDatabase): Purge? = db.rawQuery("SELECT entry, read FROM $PURGE", null)
        .use { if (it.moveToFirst()) Purge(it.getString(0), it.getInt(1) == 1) else null }

    private fun days(db: SQLiteDatabase): List<Int> =
        db.rawQuery("SELECT day FROM $PURGE_DAYS ORDER BY day", null)
            .use { buildList { while (it.moveToNext()) add(it.getInt(0)) } }

    /** Ends the purge; with [ended], also of points of that entry a backup restored meanwhile, never to come back. */
    private fun finish(db: SQLiteDatabase, ended: String? = null) = db.inTransaction {
        if (ended != null) TrashedPoints.drop(db, ended)
        db.execSQL("DELETE FROM $PURGE")
        db.execSQL("DELETE FROM $PURGE_DAYS")
    }

    private fun <T> locked(block: (SQLiteDatabase) -> T): T = pass.withLock {
        dbHelper.requireNotRestoring()
        block(dbHelper.writableDatabase)
    }
}
