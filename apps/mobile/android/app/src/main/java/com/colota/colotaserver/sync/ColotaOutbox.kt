/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

package com.Colota.colotaserver.sync

import android.database.sqlite.SQLiteDatabase
import com.Colota.colotaserver.UploadResult
import com.Colota.colotaserver.blocks.DayBlocks.SECONDS_PER_DAY
import com.Colota.data.ColotaTables.BLOCKS
import com.Colota.data.ColotaTables.DAYS
import com.Colota.data.ColotaTables.PENDING
import com.Colota.data.ColotaTables.STORED
import com.Colota.data.inTransaction
import com.Colota.util.AppLogger
import java.util.Base64

/** The blocks waiting for the server, read out in batches it takes and settled by its answers. */
internal class ColotaOutbox(private val maxBodyBytes: Int) {

    companion object {
        private const val TAG = "ColotaOutbox"
        // The server's limits for one upload: 4 MiB of JSON and 100 blocks.
        const val MAX_BODY_BYTES = 4 * 1024 * 1024
        private const val BLOCKS_PER_BATCH = 100
    }

    class Block(val hash: String, val day: Int, val replaces: String, val bytes: ByteArray)

    fun next(db: SQLiteDatabase, nowSeconds: Long): List<Block> {
        // What the JSON around the items takes.
        var room = maxBodyBytes - 1024L
        // A full server or a clock far off can clear, so those days send the same bytes again once a day.
        val sendable = "(d.refused IS NULL OR (d.refused IN ('${UploadResult.OVER_QUOTA.wire}', " +
            "'${UploadResult.OUT_OF_RANGE.wire}') AND d.refused_at <= ${nowSeconds - SECONDS_PER_DAY}))"
        return db.rawQuery(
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
    }

    /** Base64 with its quotes and comma; Android's JSON writes every `/` as `\/`. */
    private fun sentBytes(bytes: ByteArray): Long {
        val text = Base64.getEncoder().encodeToString(bytes)
        return text.length + text.count { it == '/' } + 3L
    }

    /**
     * Applies the server's answers in one transaction. A stored block replaces its blocks here as on the server and
     * makes its day plan again; a refusal holds its day.
     */
    fun apply(db: SQLiteDatabase, blocks: List<Block>, results: List<UploadResult>, nowSeconds: Long) =
        db.inTransaction {
            for ((block, result) in blocks.zip(results)) {
                when (result) {
                    UploadResult.STORED, UploadResult.ALREADY_STORED -> markStored(db, block)
                    else -> hold(db, block.day, result, nowSeconds)
                }
            }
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

    private fun hold(db: SQLiteDatabase, day: Int, result: UploadResult, nowSeconds: Long) {
        AppLogger.e(TAG, "Day $day held: the server answered ${result.wire}")
        db.execSQL(
            "UPDATE $DAYS SET refused = ?, refused_at = ? WHERE day = ?",
            arrayOf<Any>(result.wire, nowSeconds, day)
        )
    }
}
