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
import com.Colota.data.ColotaTables.KEY_COPIES
import com.Colota.data.ColotaTables.PENDING
import com.Colota.data.ColotaTables.STORED
import com.Colota.sync.colota.DayBlocks.SECONDS_PER_DAY
import com.Colota.util.AppLogger

/** Seals the next block of each day that needs one and keeps it, with a new key's copies, until it is sent. */
internal class DaySealer(private val keys: ColotaKeys, private val maxPendingBytes: Int) {

    companion object {
        private const val TAG = "DaySealer"
        // About one upload, held days included, so a full account doesn't seal its whole history to wait here.
        const val MAX_PENDING_BYTES = 4 * 1024 * 1024
    }

    private class Day(
        val series: String,
        val uploadBase: Long,
        val keyId: String?,
        val sealedKey: String?,
        val edits: Int
    )

    /** See [ColotaSync.seal]; the caller holds the pass lock. */
    fun seal(db: SQLiteDatabase, card: Card, phone: PhoneKeys, nowSeconds: Long): Int {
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
     * The size of the sealed block, or null when the day has nothing to seal now. Reading, the Keystore and sealing
     * run outside the write lock so recording isn't held up, which is safe because only one pass runs at a time.
     */
    private fun sealDay(db: SQLiteDatabase, card: Card, phone: PhoneKeys, day: Int, nowSeconds: Long): Int? {
        val row = dayRow(db, day)
        val blocks = blocks(db, day, row.series)
        val dayOver = DayBlocks.isOver(day, nowSeconds)
        val next = DayBlocks.next(dayOver, blocks, PointRows.day(db, day, row.uploadBase), row.edits > 0)
        val oldKey = if (next?.kind == BlockHeader.SYNC) dayKey(row) else null
        val key = oldKey ?: ColotaObjects.newDayKey()
        val newKey = next != null && oldKey == null
        val copies = if (newKey) DayBlocks.keyCopies(card, day, key, phone.sign) else emptyList()
        val sealedKey = if (newKey) keys.sealDayKey(key) else null
        val bytes = next?.let { DayBlocks.seal(it, card, row.series, day, key, nowSeconds, phone.sign) }
        return db.inTransaction {
            if (next != null && bytes != null) {
                saveBlock(db, day, row.series, next, bytes)
                for ((reader, copy) in listOf(card.kem, card.recovery).zip(copies)) {
                    db.insertOrThrow(KEY_COPIES, null, ContentValues().apply {
                        put("key_id", key.id)
                        put("reader", reader)
                        put("day", day)
                        put("bytes", copy)
                    })
                }
                if (sealedKey != null) {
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
            bytes?.size
        }
    }

    private fun dayRow(db: SQLiteDatabase, day: Int): Day =
        db.rawQuery(
            "SELECT series, upload_base, key_id, sealed_key, edits FROM $DAYS WHERE day = ?", arrayOf(day.toString())
        ).use { it.moveToFirst(); Day(it.getString(0), it.getLong(1), it.getString(2), it.getString(3), it.getInt(4)) }

    private fun saveBlock(db: SQLiteDatabase, day: Int, series: String, next: NextBlock, bytes: ByteArray) {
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

    private fun blocks(db: SQLiteDatabase, day: Int, series: String): List<LocalBlock> = db.rawQuery(
        "SELECT hash, first, last, count, kind, replaces, state FROM $BLOCKS WHERE day = ? AND series = ?",
        arrayOf(day.toString(), series)
    ).use {
        buildList {
            while (it.moveToNext()) {
                val kind = it.getString(4)
                add(
                    LocalBlock(
                        hash = it.getString(0), first = it.getInt(1), last = it.getInt(2), count = it.getInt(3),
                        kind = kind, combined = kind == BlockHeader.SYNC && it.getString(5).isNotEmpty(),
                        stored = it.getInt(6) == STORED
                    )
                )
            }
        }
    }

    /** The day's key for another sync block, or null when there is none or the Keystore no longer opens it. */
    private fun dayKey(row: Day): DayKey? {
        val id = row.keyId ?: return null
        val sealed = row.sealedKey ?: return null
        return keys.openDayKey(id, sealed)?.let { DayKey(id, it) }
    }
}
