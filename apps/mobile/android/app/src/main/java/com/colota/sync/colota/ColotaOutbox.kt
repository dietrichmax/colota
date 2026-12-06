/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

package com.Colota.sync.colota

import android.content.ContentValues
import android.database.sqlite.SQLiteDatabase
import com.Colota.data.ColotaTables.BLOCKS
import com.Colota.data.ColotaTables.DAYS
import com.Colota.data.ColotaTables.KEY_COPIES
import com.Colota.data.ColotaTables.PENDING
import com.Colota.data.ColotaTables.STORED
import com.Colota.sync.colota.DayBlocks.SECONDS_PER_DAY
import com.Colota.util.AppLogger
import java.util.Base64

/** The key copies and blocks waiting for the server, read out in batches it takes and settled by its answers. */
internal class ColotaOutbox(private val maxBodyBytes: Int) {

    companion object {
        private const val TAG = "ColotaOutbox"
        // The server's limits for one upload: 4 MiB of JSON, 200 key copies and 100 blocks.
        const val MAX_BODY_BYTES = 4 * 1024 * 1024
        private const val COPIES_PER_BATCH = 200
        private const val BLOCKS_PER_BATCH = 100

        fun insert(db: SQLiteDatabase, copy: Copy) {
            db.insertOrThrow(KEY_COPIES, null, ContentValues().apply {
                put("key_id", copy.keyId)
                put("reader", copy.reader)
                put("day", copy.day)
                put("bytes", copy.bytes)
            })
        }
    }

    /** A key copy waiting for the server; [ownsDay] when its key is its day's current one, so refusals hold the day. */
    class Copy(val keyId: String, val reader: String, val day: Int, val bytes: ByteArray, val ownsDay: Boolean = false)

    class Block(val hash: String, val day: Int, val replaces: String, val bytes: ByteArray)

    class Batch(val copies: List<Copy>, val blocks: List<Block>)

    /** Key copies first, since the server stores them before the blocks of the same batch. */
    fun next(db: SQLiteDatabase, nowSeconds: Long): Batch {
        // What the JSON around the items takes.
        var room = maxBodyBytes - 1024L
        // A full server or a clock far off can clear, so those days send the same bytes again once a day.
        val sendable = "(d.refused IS NULL OR (d.refused IN ('${UploadResult.OVER_QUOTA.wire}', " +
            "'${UploadResult.OUT_OF_RANGE.wire}') AND d.refused_at <= ${nowSeconds - SECONDS_PER_DAY}))"
        val copies = db.rawQuery(
            "SELECT c.key_id, c.reader, c.day, c.bytes, c.key_id = d.key_id FROM $KEY_COPIES c " +
                "LEFT JOIN $DAYS d ON d.day = c.day " +
                "WHERE d.day IS NULL OR $sendable ORDER BY c.day DESC LIMIT $COPIES_PER_BATCH",
            null
        ).use {
            buildList {
                while (it.moveToNext()) {
                    val bytes = it.getBlob(3)
                    add(Copy(it.getString(0), it.getString(1), it.getInt(2), bytes, it.getInt(4) == 1))
                    room -= sentBytes(bytes)
                }
            }
        }
        val blocks = db.rawQuery(
            "SELECT b.hash, b.day, b.replaces, b.bytes FROM $BLOCKS b JOIN $DAYS d ON d.day = b.day " +
                "WHERE b.state = $PENDING AND $sendable ORDER BY b.day DESC LIMIT $BLOCKS_PER_BATCH",
            null
        ).use {
            buildList {
                while (it.moveToNext()) {
                    val bytes = it.getBlob(3)
                    room -= sentBytes(bytes)
                    if (room < 0 && isNotEmpty()) break
                    add(Block(it.getString(0), it.getInt(1), it.getString(2), bytes))
                }
            }
        }
        return Batch(copies, blocks)
    }

    /** Base64 with its quotes and comma; Android's JSON writes every `/` as `\/`. */
    private fun sentBytes(bytes: ByteArray): Long {
        val text = Base64.getEncoder().encodeToString(bytes)
        return text.length + text.count { it == '/' } + 3L
    }

    /**
     * Applies the server's answers in one transaction. A stored block replaces its blocks here as on the server and
     * makes its day plan again; a refusal holds its day. Returns how many items were stored or held.
     */
    fun apply(db: SQLiteDatabase, batch: Batch, uploaded: Uploaded, nowSeconds: Long): Int = db.inTransaction {
        var settled = 0
        for ((copy, result) in batch.copies.zip(uploaded.keyCopies)) {
            when {
                result == UploadResult.STORED || result == UploadResult.ALREADY_STORED -> delete(db, copy)
                copy.ownsDay -> hold(db, copy.day, result, nowSeconds)
                // An old day key from a takeover holds no day: a full server or a clock far off can clear, so it
                // goes again next pass; any other refusal never will, and the recovery copy still reads the day.
                result == UploadResult.OVER_QUOTA || result == UploadResult.OUT_OF_RANGE -> continue
                else -> {
                    AppLogger.e(TAG, "Day ${copy.day}: a key copy was dropped, the server answered ${result.wire}")
                    delete(db, copy)
                }
            }
            settled++
        }
        for ((block, result) in batch.blocks.zip(uploaded.blocks)) {
            when (result) {
                UploadResult.STORED, UploadResult.ALREADY_STORED -> markStored(db, block)
                UploadResult.MISSING_KEY_COPY -> if (lostKey(db, block)) {
                    // MonthKeys.resend sends the copies again and frees the day.
                    hold(db, block.day, result, nowSeconds)
                } else {
                    AppLogger.w(TAG, "Day ${block.day}: the block waits for its key")
                    continue
                }
                else -> hold(db, block.day, result, nowSeconds)
            }
            settled++
        }
        settled
    }

    private fun markStored(db: SQLiteDatabase, block: Block) {
        db.execSQL("UPDATE $BLOCKS SET state = $STORED, bytes = NULL WHERE hash = ?", arrayOf(block.hash))
        val replaced = block.replaces.split(" ").filter { it.isNotEmpty() }
        if (replaced.isNotEmpty()) {
            db.execSQL(
                "DELETE FROM $BLOCKS WHERE day = ? AND hash IN (${replaced.joinToString { "?" }})",
                arrayOf<Any>(block.day, *replaced.toTypedArray())
            )
        }
        db.execSQL(
            "UPDATE $DAYS SET dirty = 1, refused = NULL, refused_at = NULL WHERE day = ?",
            arrayOf(block.day)
        )
    }

    /** Whether the server lost the copies of the day's key: none waits here, so a delete took them. */
    private fun lostKey(db: SQLiteDatabase, block: Block): Boolean {
        val key = Signed.unframe(block.bytes, 2)?.let { Signed.unframe(it[0], 3) }
            ?.let { BlockHeader.fromJson(it[0]) }?.key
        return db.rawQuery(
            "SELECT 1 FROM $DAYS d WHERE d.day = ? AND d.key_id = ? " +
                "AND NOT EXISTS (SELECT 1 FROM $KEY_COPIES c WHERE c.key_id = d.key_id)",
            arrayOf(block.day.toString(), key)
        ).use { it.moveToFirst() }
    }

    private fun delete(db: SQLiteDatabase, copy: Copy) =
        db.execSQL("DELETE FROM $KEY_COPIES WHERE key_id = ? AND reader = ?", arrayOf(copy.keyId, copy.reader))

    private fun hold(db: SQLiteDatabase, day: Int, result: UploadResult, nowSeconds: Long) {
        AppLogger.e(TAG, "Day $day held: the server answered ${result.wire}")
        db.execSQL(
            "UPDATE $DAYS SET refused = ?, refused_at = ? WHERE day = ?",
            arrayOf<Any>(result.wire, nowSeconds, day)
        )
    }
}
