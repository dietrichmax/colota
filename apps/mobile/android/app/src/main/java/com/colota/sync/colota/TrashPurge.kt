/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

package com.Colota.sync.colota

import android.database.sqlite.SQLiteDatabase
import com.Colota.data.ColotaTables.BLOCKS
import com.Colota.data.ColotaTables.DAYS
import com.Colota.data.ColotaTables.FIRST_DAY
import com.Colota.data.ColotaTables.KEY_COPIES
import com.Colota.data.ColotaTables.OWN
import com.Colota.data.ColotaTables.PENDING
import com.Colota.data.ColotaTables.PURGE
import com.Colota.data.ColotaTables.PURGE_DAYS
import com.Colota.data.ColotaTables.STATE
import com.Colota.data.ColotaTables.TRASH
import com.Colota.data.DatabaseHelper
import com.Colota.data.DatabaseHelper.Companion.TABLE_LOCATIONS
import com.Colota.sync.colota.DayBlocks.SECONDS_PER_DAY
import com.Colota.util.AppLogger
import java.time.ZoneId
import java.util.Base64
import java.util.concurrent.locks.ReentrantLock
import kotlin.concurrent.withLock

/**
 * Deletes a due trash entry for good, one at a time and across passes: reads back the UTC days around its dates,
 * keeps the points of those days that aren't the entry's and that the phone doesn't send itself, deletes every day
 * that held one of the entry's points, seals the kept points again into one block per day in a series of their own,
 * lets the day's own points go up again with the next sync and ends the entry. Each step is written before the next
 * request, so a crash or a lost answer repeats the step and loses nothing.
 */
internal class TrashPurge(
    private val dbHelper: DatabaseHelper,
    private val keys: ColotaKeys,
    private val pass: ReentrantLock
) {

    companion object {
        private const val TAG = "TrashPurge"
        // The server takes a request until at most an hour ahead; half leaves room for a phone clock ahead.
        private const val REQUEST_SECONDS = 1800L
    }

    private class Purge(val entry: String, val read: Boolean)

    /** One step or more of the first due entry of [trash], or of the one under way. */
    suspend fun run(api: ColotaApi, trash: List<TrashEntry>, now: () -> Long): Answer<Unit> {
        val purge = locked { current(it) }
        if (purge?.read == true) return delete(api, purge.entry, now)
        val entry = trash.firstOrNull { it.due && (purge == null || it.id == purge.entry) }
        if (entry == null) {
            // Only a purge that deleted nothing yet is under way here, so dropping it loses nothing.
            if (purge != null) locked { finish(it) }
            return Answer.Ok(Unit)
        }
        if (locked { TrashedPoints.waiting(it, entry) || unsent(it, window(entry, now)) }) return Answer.Ok(Unit)
        locked { it.execSQL("INSERT OR IGNORE INTO $PURGE (entry, read) VALUES (?, 0)", arrayOf(entry.id)) }
        return read(api, entry, now)
    }

    private suspend fun read(api: ColotaApi, entry: TrashEntry, now: () -> Long): Answer<Unit> {
        val (card, phone) = signer() ?: return Answer.Ok(Unit)
        val info = when (val answer = api.account()) {
            is Answer.Ok -> answer.value
            is Answer.Refused -> return answer
            is Answer.RateLimited -> return answer
            is Answer.Retry -> return answer
        }
        val check = HistoryCheck(card.account, decode(card.root), card.recovery, phone.kem)
        val cards = check.cards(info)
        val window = window(entry, now)
        var from = window.first
        val to = window.last
        while (from <= to) {
            val page = when (val answer = api.days(from, to, blocks = true)) {
                is Answer.Ok -> answer.value
                is Answer.Refused -> return answer
                is Answer.RateLimited -> return answer
                is Answer.Retry -> return answer
            }
            check.copies(page.days, cards)
            for (day in page.days) {
                val points = mutableListOf<BlockPoint>()
                check.day(day, info.generation, cards) { points += it }
                keep(entry, day.day, points)
            }
            from = page.next ?: break
        }
        locked { db ->
            db.inTransaction {
                db.execSQL("UPDATE $PURGE SET read = 1")
                TrashedPoints.drop(db, entry.id)
            }
        }
        return delete(api, entry.id, now)
    }

    /** Keeps what [day] must hold again once it is deleted, if the server holds a point of [entry] there. */
    private fun keep(entry: TrashEntry, day: Int, points: List<BlockPoint>) {
        val zones = HashMap<String, ZoneId>()
        fun trashed(point: BlockPoint) =
            TrashedPoints.covers(entry, day * SECONDS_PER_DAY + point.time, zones.getOrPut(point.zone) {
                TrashedPoints.zoneOf(point.zone)
            })
        if (points.none(::trashed)) return
        locked { db ->
            // The phone sends its own points of the day again by itself.
            val own = PointRows.held(db, day, own = true)
            val kept = points
                .filterNot { trashed(it) || PointRows.Held(day * SECONDS_PER_DAY + it.time, it.lat, it.lon) in own }
                .sortedBy { it.time }
                .mapIndexed { index, point -> point.copy(upload = index + 1) }
            db.execSQL(
                "INSERT OR REPLACE INTO $PURGE_DAYS (day, points) VALUES (?, ?)",
                arrayOf<Any>(day, BlockPoints.encode(kept))
            )
        }
    }

    /** Deletes the days still to delete, a run of consecutive days per request, then ends the entry. */
    private suspend fun delete(api: ColotaApi, entry: String, now: () -> Long): Answer<Unit> {
        val (card, phone) = signer() ?: return Answer.Ok(Unit)
        for (run in runs(locked { days(it) })) {
            val request = ColotaObjects.deleteRequest(card, run.first, run.last, now() + REQUEST_SECONDS, phone.sign)
            when (val answer = api.delete(request)) {
                is Answer.Ok -> locked { reset(it, card, phone, run, answer.value, now()) }
                is Answer.Refused -> {
                    // Nothing of this run was deleted; the entry stays due and is read again next time.
                    locked { finish(it) }
                    return answer
                }
                is Answer.RateLimited -> return answer
                is Answer.Retry -> return answer
            }
        }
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
     * After the server deleted [days] at [deletedAt]: forgets their blocks and key copies, starts each day again with
     * a new series sealed at [deletedAt] or later and seals its kept points into a block of their own.
     */
    private fun reset(db: SQLiteDatabase, card: Card, phone: PhoneKeys, days: IntRange, deletedAt: Long, now: Long) =
        db.inTransaction {
            for (day in days) {
                val kept = db.rawQuery("SELECT points FROM $PURGE_DAYS WHERE day = ?", arrayOf(day.toString()))
                    .use { it.moveToFirst(); BlockPoints.decode(it.getBlob(0)) }
                for (table in listOf(BLOCKS, KEY_COPIES, DAYS)) db.delete(table, "day = ?", arrayOf(day.toString()))
                db.execSQL(
                    "INSERT INTO $DAYS (day, series, upload_base, dirty, over, edits, not_before) " +
                        "SELECT ?, ?, COALESCE(MIN(id) - 1, (SELECT seen_id FROM $STATE)), 1, 0, 0, ? " +
                        "FROM (SELECT id, timestamp FROM $TABLE_LOCATIONS UNION ALL " +
                        "SELECT id, timestamp FROM $TRASH) WHERE timestamp >= ? AND timestamp < ? AND $OWN",
                    arrayOf<Any>(
                        day, ColotaObjects.newSeries(), deletedAt, day * SECONDS_PER_DAY, (day + 1) * SECONDS_PER_DAY
                    )
                )
                if (kept.isNotEmpty()) sealKept(db, card, phone, day, kept, maxOf(now, deletedAt))
                db.delete(PURGE_DAYS, "day = ?", arrayOf(day.toString()))
            }
        }

    /** A series of its own, so no block of the day's series ever replaces these points. */
    private fun sealKept(db: SQLiteDatabase, card: Card, phone: PhoneKeys, day: Int, kept: List<BlockPoint>, at: Long) {
        val key = ColotaObjects.newDayKey()
        val series = ColotaObjects.newSeries()
        val next = NextBlock(BlockHeader.SYNC, kept, emptyList())
        DaySealer.saveBlock(db, day, series, next, DayBlocks.seal(next, card, series, day, key, at, phone.sign))
        for ((reader, copy) in listOf(card.kem, card.recovery).zip(DayBlocks.keyCopies(card, day, key, phone.sign))) {
            ColotaOutbox.insert(db, ColotaOutbox.Copy(key.id, reader, day, copy))
        }
    }

    /** The UTC days a point of [entry] can lie in, within the server's range. */
    private fun window(entry: TrashEntry, now: () -> Long): IntRange =
        maxOf(entry.from.toEpochDay() - 1, FIRST_DAY.toLong()).toInt()..
            minOf(entry.to.toEpochDay() + 1, now() / SECONDS_PER_DAY + 1).toInt()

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

    /** The registered card and this phone's keys, or null when they don't belong together. */
    private fun signer(): Pair<Card, PhoneKeys>? {
        val card = locked { ColotaState.card(it, registered = true) } ?: return null
        val phone = keys.phone()?.takeIf { it.owns(card) }
        if (phone == null) AppLogger.w(TAG, "The sync state belongs to other keys, the trash waits")
        return phone?.let { card to it }
    }

    private fun runs(days: List<Int>): List<IntRange> = buildList {
        for (day in days) {
            val last = lastOrNull()
            if (last != null && last.last + 1 == day) set(size - 1, last.first..day) else add(day..day)
        }
    }

    private fun <T> locked(block: (SQLiteDatabase) -> T): T = pass.withLock {
        dbHelper.requireNotRestoring()
        block(dbHelper.writableDatabase)
    }

    private fun decode(text: String) = Base64.getDecoder().decode(text)
}
