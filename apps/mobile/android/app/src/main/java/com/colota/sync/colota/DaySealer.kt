/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

package com.Colota.sync.colota

import android.content.ContentValues
import android.database.sqlite.SQLiteDatabase
import com.Colota.data.ColotaTables.BLOCKS
import com.Colota.data.ColotaTables.DAYS
import com.Colota.data.ColotaTables.FIRST_DAY
import com.Colota.data.ColotaTables.PENDING
import com.Colota.data.ColotaTables.STORED
import com.Colota.sync.colota.DayBlocks.SECONDS_PER_DAY
import com.Colota.util.AppLogger

/** Seals the next block of each day that needs one and keeps it, with a new key's copies, until it is sent. */
internal class DaySealer(private val keys: ColotaKeys, private val maxPendingBytes: Int) {

    private val monthKeys = MonthKeys(keys)

    companion object {
        private const val TAG = "DaySealer"
        // About one upload, held days included, so a full account doesn't seal its whole history to wait here.
        const val MAX_PENDING_BYTES = 4 * 1024 * 1024

        fun saveBlock(db: SQLiteDatabase, day: Int, series: String, next: NextBlock, bytes: ByteArray) {
            db.insertOrThrow(BLOCKS, null, ContentValues().apply {
                put("hash", ColotaObjects.hash(bytes))
                put("day", day)
                put("series", series)
                put("first", next.first)
                put("last", next.last)
                put("count", next.points.size)
                put("kind", next.kind)
                put("replaces", next.replaces.joinToString(" "))
                put("bytes", bytes)
                put("state", PENDING)
            })
        }
    }

    private class Day(
        val series: String,
        val uploadBase: Long,
        val keyId: String?,
        val edits: Int,
        val notBefore: Long
    )

    /** See [ColotaSync.seal]; the caller holds the pass lock. [resent] is [MonthKeys.resend]'s, one per pass. */
    fun seal(db: SQLiteDatabase, card: Card, phone: PhoneKeys, nowSeconds: Long, resent: MutableSet<String>): Int {
        monthKeys.resend(db, card, phone, resent)
        var pending = pendingBytes(db)
        var sealed = 0
        for (day in daysToSeal(db, nowSeconds)) {
            if (pending >= maxPendingBytes) break
            try {
                val bytes = sealDay(db, card, phone, day, nowSeconds) ?: continue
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
     * The size of the sealed blocks, or null when the day has nothing to seal now. Reading, the Keystore and sealing
     * run outside the write lock so recording isn't held up, which is safe because only one pass runs at a time. A
     * block sealed once the day is over comes with a new summary of all its points, unless the day holds points of
     * another series the phone no longer has, as after a trash purge, which a summary would hide.
     */
    private fun sealDay(db: SQLiteDatabase, card: Card, phone: PhoneKeys, day: Int, nowSeconds: Long): Int? {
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
        val summarySeries = summaries.firstOrNull()?.second ?: ColotaObjects.newSeries()
        val kept = if (next != null) monthKeys.find(db, day) else null
        val key = kept?.key ?: ColotaObjects.newDayKey()
        val newKey = next != null && kept == null
        val copies = if (newKey) DayBlocks.keyCopies(card, day, key, phone.sign) else emptyList()
        val sealedKey = if (newKey) keys.sealDayKey(key) else kept?.sealed
        val sealedAt = maxOf(nowSeconds, row.notBefore)
        val bytes = next?.let { DayBlocks.seal(it, card, row.series, day, key, sealedAt, phone.sign) }
        val summaryBytes = summary?.let { DayBlocks.seal(it, card, summarySeries, day, key, sealedAt, phone.sign) }
        return db.inTransaction {
            if (next != null && bytes != null) {
                saveBlock(db, day, row.series, next, bytes)
                if (summary != null && summaryBytes != null) saveBlock(db, day, summarySeries, summary, summaryBytes)
                for ((reader, copy) in listOf(card.kem, card.recovery).zip(copies)) {
                    ColotaOutbox.insert(db, ColotaOutbox.Copy(key.id, reader, day, copy))
                }
                if (sealedKey != null && key.id != row.keyId) {
                    db.execSQL(
                        "UPDATE $DAYS SET key_id = ?, sealed_key = ? WHERE day = ?",
                        arrayOf<Any>(key.id, sealedKey, day)
                    )
                }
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
            "SELECT series, upload_base, key_id, edits, not_before FROM $DAYS WHERE day = ?",
            arrayOf(day.toString())
        ).use {
            it.moveToFirst()
            Day(it.getString(0), it.getLong(1), it.getString(2), it.getInt(3), it.getLong(4))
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
