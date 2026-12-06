/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

package com.Colota.sync.colota

import com.Colota.sync.colota.BlockHeader.Companion.DAY
import com.Colota.sync.colota.BlockHeader.Companion.SUMMARY
import com.Colota.sync.colota.BlockHeader.Companion.SYNC
import java.util.Base64

/** A block of one day and series as this phone keeps it; [count] is how many points were sealed into it. */
data class LocalBlock(
    val hash: String,
    val first: Int,
    val last: Int,
    val count: Int,
    val kind: String,
    val combined: Boolean,
    val stored: Boolean
)

/** The next block to seal: its points in time order, the blocks it replaces and a summary's [extra] columns. */
class NextBlock(
    val kind: String,
    val points: List<BlockPoint>,
    val replaces: List<String>,
    val extra: List<IntArray> = emptyList()
) {
    // A summary spans every upload number, so it overlaps the day's earlier summary and replaces it.
    val first get() = if (kind == SUMMARY) 1 else points.minOf { it.upload }
    val last get() = if (kind == SUMMARY) Int.MAX_VALUE else points.maxOf { it.upload }
}

/**
 * Decides and seals the blocks of one UTC day and series. New points go into a `sync` block, [SINGLES_PER_COMBINE]
 * stored single blocks become one, and once the day is over or a point changed a `day` block replaces them all. A
 * block is sealed once and its bytes are sent until the server holds them, so nothing is planned while one is unsent.
 */
object DayBlocks {

    const val SINGLES_PER_COMBINE = 120
    // Points from just before midnight can still arrive after it, such as the anchor point of a pause zone.
    private const val GRACE_SECONDS = 3600L
    const val SECONDS_PER_DAY = 86_400L

    fun isOver(day: Int, nowSeconds: Long) = nowSeconds >= (day + 1L) * SECONDS_PER_DAY + GRACE_SECONDS

    /**
     * The next block, or null when there is nothing to seal; call again after each stored block until it is null.
     * [blocks] are this card's blocks of the day and series. [points] are the day's points of the series, each with
     * its own upload number; the numbers rise, so a point above every block's range is new. A number at or below
     * that belongs to exactly one block, which the seal, the numbers and the block row being saved together ensure.
     * [edited] says a point changed, so a `day` block replaces the day even before it is over.
     */
    fun next(
        dayOver: Boolean,
        blocks: List<LocalBlock>,
        points: List<BlockPoint>,
        edited: Boolean = false
    ): NextBlock? {
        if (blocks.any { !it.stored }) return null
        val uploads = points.map { it.upload }.toIntArray().apply { sort() }
        require(uploads.isEmpty() || uploads[0] >= 1) { "Upload numbers start at 1" }
        require((1 until uploads.size).all { uploads[it - 1] < uploads[it] }) { "An upload number is used twice" }
        // A block replaces others only with every point they hold, or replacing them would delete points.
        fun holdsAll(block: LocalBlock) = countIn(uploads, block.first, block.last) == block.count
        val sealedUpTo = blocks.maxOfOrNull { it.last } ?: 0
        val fresh = points.filter { it.upload > sealedUpTo }

        if (dayOver || edited) {
            val final = !edited && blocks.singleOrNull()?.kind == DAY && fresh.isEmpty()
            if (!final && points.isNotEmpty() && blocks.all(::holdsAll)) {
                return NextBlock(DAY, sorted(points), blocks.map { it.hash })
            }
        }
        if (fresh.isNotEmpty()) return NextBlock(SYNC, sorted(fresh), emptyList())
        // Singles before one that lost a point stay as they are, so the rest of the day still combines.
        val singles = blocks.filter { it.kind == SYNC && !it.combined }.sortedBy { it.first }
        val run = singles.drop(singles.indexOfLast { !holdsAll(it) } + 1)
        if (run.size < SINGLES_PER_COMBINE) return null
        val first = run.first().first
        val last = run.last().last
        return NextBlock(SYNC, sorted(points.filter { it.upload in first..last }), run.map { it.hash })
    }

    fun seal(
        next: NextBlock,
        card: Card,
        series: String,
        day: Int,
        key: DayKey,
        sealedSeconds: Long,
        signSeed: ByteArray
    ): ByteArray {
        require(next.points.all { it.time in 0 until SECONDS_PER_DAY }) { "A point outside its UTC day" }
        val header = BlockHeader(
            account = card.account, device = card.device, generation = card.generation, series = series, day = day,
            first = next.first, last = next.last, kind = next.kind, key = key.id, replaces = next.replaces,
            sealed = sealedSeconds
        )
        val plaintext = BlockPoints.pack(BlockPoints.encode(next.points, next.extra))
        return ColotaObjects.sealBlock(header, plaintext, key.bytes, signSeed)
    }

    /** One copy for the phone's `kem` and one for the account's `recovery`; the server wants both before a block. */
    fun keyCopies(card: Card, day: Int, key: DayKey, signSeed: ByteArray): List<ByteArray> =
        listOf(card.kem, card.recovery).map { keyCopy(card, day, key, signSeed, it) }

    /** A copy of [key] for [reader], one of [card]'s reader keys in base64. */
    fun keyCopy(card: Card, day: Int, key: DayKey, signSeed: ByteArray, reader: String): ByteArray {
        val public = Base64.getDecoder().decode(reader)
        val header =
            KeyCopyHeader(card.account, card.device, card.generation, key.id, day, ColotaObjects.readerId(public))
        return ColotaObjects.sealKeyCopy(header, public, key.bytes, signSeed)
    }

    private fun countIn(sorted: IntArray, first: Int, last: Int): Int {
        val from = sorted.binarySearch(first).let { if (it >= 0) it else -it - 1 }
        val to = sorted.binarySearch(last).let { if (it >= 0) it + 1 else -it - 1 }
        return to - from
    }

    private fun sorted(points: List<BlockPoint>) = points.sortedWith(compareBy({ it.time }, { it.upload }))
}
