/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

package com.Colota.colotaserver.takeover

import com.Colota.colotaserver.StoredBlock
import com.Colota.colotaserver.StoredDay
import com.Colota.colotaserver.format.BlockHeader
import com.Colota.colotaserver.format.BlockPoint
import com.Colota.colotaserver.format.BlockPoints
import com.Colota.colotaserver.format.ColotaObjects

/** The server's history doesn't match what the account's seed allows. */
class HistoryMismatch(message: String) : Exception(message)

/** Checks what the server holds of [account] against the account's [blockKey]. */
internal class HistoryCheck(private val account: String, private val blockKey: ByteArray) {

    /**
     * Checks each block of [day] against its hash and listing, opens it with the block key and hands its points but a
     * summary's to [take] once it passed, so a day of many blocks never sits in memory whole.
     */
    fun day(day: StoredDay, take: (List<BlockPoint>) -> Unit) =
        check(day, summaries = false) { _, _, points -> take(points) }

    /** Checks each block of [day] as [day] does and hands it to [each] with its header, a summary included. */
    fun blocks(day: StoredDay, each: (StoredBlock, BlockHeader, List<BlockPoint>) -> Unit) =
        check(day, summaries = true, each)

    private fun check(
        day: StoredDay,
        summaries: Boolean,
        each: (StoredBlock, BlockHeader, List<BlockPoint>) -> Unit
    ) {
        for (entry in day.inventory) {
            val bytes = entry.block ?: throw HistoryMismatch("A block was not sent")
            if (ColotaObjects.hash(bytes) != entry.hash) throw HistoryMismatch("A block doesn't match its hash")
            val (header, plaintext) = ColotaObjects.openBlock(bytes, blockKey)
                ?: throw HistoryMismatch("A block doesn't open")
            val matches = header.account == account && header.device == entry.device && header.day == day.day &&
                header.series == entry.series && header.first == entry.first && header.last == entry.last
            if (!matches) throw HistoryMismatch("A block doesn't match its listing")
            // A summary repeats points of the day's other blocks, thinned, with its count and path after them.
            val summary = header.kind == BlockHeader.SUMMARY
            if (!summary || summaries) each(entry, header, pointsOf(plaintext, if (summary) 2 else 0))
        }
    }

    private fun pointsOf(plaintext: ByteArray, extra: Int): List<BlockPoint> = try {
        BlockPoints.decodeColumns(BlockPoints.unpack(plaintext), extra).first
    } catch (e: IllegalArgumentException) {
        throw HistoryMismatch("A block's points don't read")
    }
}
