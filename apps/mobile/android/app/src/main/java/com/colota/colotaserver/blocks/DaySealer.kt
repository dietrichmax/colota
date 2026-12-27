/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

package com.Colota.colotaserver.blocks

import android.content.ContentValues
import android.database.sqlite.SQLiteDatabase
import com.Colota.colotaserver.blocks.DayBlocks.SECONDS_PER_DAY
import com.Colota.colotaserver.format.BlockHeader
import com.Colota.colotaserver.format.ColotaObjects
import com.Colota.colotaserver.sync.ColotaSync
import com.Colota.colotaserver.sync.SyncAccount
import com.Colota.data.ColotaTables.BLOCKS
import com.Colota.data.ColotaTables.DAYS
import com.Colota.data.ColotaTables.FIRST_DAY
import com.Colota.data.ColotaTables.PENDING
import com.Colota.data.ColotaTables.STORED
import com.Colota.data.inTransaction
import com.Colota.util.AppLogger

/** Seals the next block of each day that needs one and keeps it until it is sent. */
internal class DaySealer(private val maxPendingBytes: Int) {

    companion object {
        private const val TAG = "DaySealer"
        // About one upload, held days included, so a full account doesn't seal its whole history to wait here.
        const val MAX_PENDING_BYTES = 4 * 1024 * 1024

        fun saveBlock(db: SQLiteDatabase, day: Int, series: String, next: NextBlock, bytes: ByteArray) = insertBlock(
            db, ColotaObjects.hash(bytes), day, series, next.first, next.last, next.points.size, next.kind,
            next.replaces, bytes
        )

        /** A block row, pending with its [bytes] until the server holds it, and stored without them. */
        fun insertBlock(
            db: SQLiteDatabase,
            hash: String,
            day: Int,
            series: String,
            first: Int,
            last: Int,
            count: Int,
            kind: String,
            replaces: List<String>,
            bytes: ByteArray?
        ) {
            db.insertOrThrow(BLOCKS, null, ContentValues().apply {
                put("hash", hash)
                put("day", day)
                put("series", series)
                put("first", first)
                put("last", last)
                put("count", count)
                put("kind", kind)
                put("replaces", replaces.joinToString(" "))
                if (bytes != null) put("bytes", bytes)
                put("state", if (bytes == null) STORED else PENDING)
            })
        }
    }

    private class Day(
        val series: String,
        val uploadBase: Long,
        val edits: Int,
        val notBefore: Long
    )

    /** See [ColotaSync.seal]; the caller holds the pass lock. */
    fun seal(db: SQLiteDatabase, account: SyncAccount, blockKey: ByteArray, nowSeconds: Long): Int {
        val held = held(db)
        var pending = pendingBytes(db)
        var sealed = 0
        for (day in daysToSeal(db, nowSeconds)) {
            // Newest first. A backlog the server refuses must not keep the days recorded after it from going up.
            val waiting = if (day > held.newestDay) pending - held.bytes else pending
            if (waiting >= maxPendingBytes) break
            try {
                val bytes = sealDay(db, account, blockKey, day, nowSeconds) ?: continue
                pending += bytes
                sealed++
            } catch (e: IllegalArgumentException) {
                // The day stays dirty and is tried again; the other days go on.
                AppLogger.e(TAG, "Day $day not sealed", e)
            }
        }
        return sealed
    }

    private fun pendingBytes(db: SQLiteDatabase): Long =
        db.rawQuery("SELECT COALESCE(SUM(LENGTH(bytes)), 0) FROM $BLOCKS WHERE state = $PENDING", null)
            .use { it.moveToFirst(); it.getLong(0) }

    private class Held(val bytes: Long, val newestDay: Int)

    /** The blocks of refused days still kept here. */
    private fun held(db: SQLiteDatabase): Held =
        db.rawQuery(
            "SELECT COALESCE(SUM(LENGTH(b.bytes)), 0), COALESCE(MAX(b.day), 0) FROM $BLOCKS b JOIN $DAYS d " +
                "ON d.day = b.day WHERE b.state = $PENDING AND d.refused IS NOT NULL",
            null
        ).use { it.moveToFirst(); Held(it.getLong(0), it.getInt(1)) }

    private fun daysToSeal(db: SQLiteDatabase, nowSeconds: Long): List<Int> {
        val tomorrow = nowSeconds / SECONDS_PER_DAY + 1
        return db.rawQuery(
            "SELECT day, dirty FROM $DAYS WHERE (dirty = 1 OR over = 0) AND refused IS NULL AND day BETWEEN ? AND ? " +
                "ORDER BY day DESC",
            arrayOf(FIRST_DAY.toString(), tomorrow.toString())
        ).use {
            buildList {
                while (it.moveToNext()) {
                    val day = it.getInt(0)
                    if (it.getInt(1) == 1 || DayBlocks.isOver(day, nowSeconds)) add(day)
                }
            }
        }
    }

    /**
     * The size of the sealed blocks, or null when the day has nothing to seal now. Reading and sealing run outside the
     * write lock so recording isn't held up, which is safe because only one pass runs at a time. A block sealed once
     * the day is over comes with a new summary of all its points, unless the day holds points of another series the
     * phone no longer has, as after a trash purge, which a summary would hide.
     */
    private fun sealDay(
        db: SQLiteDatabase,
        account: SyncAccount,
        blockKey: ByteArray,
        day: Int,
        nowSeconds: Long
    ): Int? {
        val row = dayRow(db, day)
        val (own, others) = blocks(db, day).partition { it.second == row.series }
        val (summaries, foreign) = others.partition { it.first.kind == BlockHeader.SUMMARY }
        val dayOver = DayBlocks.isOver(day, nowSeconds)
        val points = PointRows.day(db, day, row.uploadBase)
        // A new summary replaces the stored one, so nothing is planned while one is unsent.
        val next = if (summaries.all { it.first.stored }) {
            DayBlocks.next(dayOver, own.map { it.first }, points, row.edits > 0)
        } else {
            null
        }
        val summary = next?.takeIf { dayOver && foreign.isEmpty() }
            ?.let { DaySummary.of(day, points, summaries.map { it.first.hash }) }
        val summarySeries = summaries.firstOrNull()?.second ?: ColotaObjects.newId()
        val sealedAt = maxOf(nowSeconds, row.notBefore)
        val bytes = next?.let { DayBlocks.seal(it, account, row.series, day, blockKey, sealedAt) }
        val summaryBytes = summary?.let { DayBlocks.seal(it, account, summarySeries, day, blockKey, sealedAt) }
        return db.inTransaction {
            if (next != null && bytes != null) {
                saveBlock(db, day, row.series, next, bytes)
                if (summary != null && summaryBytes != null) saveBlock(db, day, summarySeries, summary, summaryBytes)
            }
            // An edit made while this pass read the day isn't in the block, so it keeps the day dirty and counted.
            val sealedEdits = if (next?.kind == BlockHeader.DAY) row.edits else 0
            db.execSQL(
                "UPDATE $DAYS SET dirty = edits > ?, over = ?, edits = edits - ? WHERE day = ?",
                arrayOf<Any>(row.edits, if (dayOver) 1 else 0, sealedEdits, day)
            )
            bytes?.let { it.size + (summaryBytes?.size ?: 0) }
        }
    }

    private fun dayRow(db: SQLiteDatabase, day: Int): Day =
        db.rawQuery(
            "SELECT series, upload_base, edits, not_before FROM $DAYS WHERE day = ?",
            arrayOf(day.toString())
        ).use {
            it.moveToFirst()
            Day(it.getString(0), it.getLong(1), it.getInt(2), it.getLong(3))
        }

    /** Every block of [day], each with its series. */
    private fun blocks(db: SQLiteDatabase, day: Int): List<Pair<LocalBlock, String>> =
        db.rawQuery(
            "SELECT hash, first, last, count, kind, replaces, state, series FROM $BLOCKS WHERE day = ?",
            arrayOf(day.toString())
        ).use {
            buildList {
                while (it.moveToNext()) {
                    val kind = it.getString(4)
                    val block = LocalBlock(
                        hash = it.getString(0), first = it.getInt(1), last = it.getInt(2), count = it.getInt(3),
                        kind = kind, combined = kind == BlockHeader.SYNC && it.getString(5).isNotEmpty(),
                        stored = it.getInt(6) == STORED
                    )
                    add(block to it.getString(7))
                }
            }
        }
}
