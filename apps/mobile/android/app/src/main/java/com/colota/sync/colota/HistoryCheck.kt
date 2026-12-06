/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

package com.Colota.sync.colota

import com.Colota.sync.colota.DayBlocks.SECONDS_PER_DAY
import java.util.Base64

/** The server's history doesn't match what the recovery words and the account's cards allow. */
class HistoryMismatch(message: String) : Exception(message)

/** A day key as a reader got it, with the day its copies name. */
class ReadKey(val day: Int, val bytes: ByteArray)

/** Checks what the server holds of [account] against the recovery words' [root] and [recovery] keys. */
internal class HistoryCheck(
    private val account: String,
    private val root: ByteArray,
    private val recovery: String,
    private val recoverySeed: ByteArray
) {

    // Keys of earlier pages stay, since the server sends a copy once per page.
    private val keys = mutableMapOf<String, ReadKey>()

    /** The account's cards by generation, each signed by the words' root key and naming the words' keys. */
    fun cards(info: AccountInfo): Map<Int, Card> {
        if (info.generation < 1 || info.cards.size != info.generation) throw HistoryMismatch("Cards missing")
        return info.cards.withIndex().associate { (index, bytes) ->
            val card = Card.verify(bytes, root) ?: throw HistoryMismatch("A card isn't signed by the words")
            val ours = card.account == account && card.root == base64(root) && card.recovery == recovery
            if (!ours) throw HistoryMismatch("A card is for another account")
            if (card.generation != index + 1) throw HistoryMismatch("A card is out of order")
            card.generation to card
        }
    }

    /**
     * Opens the key copies of a page with the recovery key, each signed by its card's phone and sent with a day of
     * the month it serves. A month key's copy can come with a later day than a block that uses it, so this runs for
     * the whole page before [day].
     */
    fun copies(days: List<StoredDay>, cards: Map<Int, Card>) = days.forEach { day ->
        for (bytes in day.keyCopies) {
            val (card, opened) = cards.values.firstNotNullOfOrNull { card ->
                ColotaObjects.openKeyCopy(bytes, decode(card.sign), recoverySeed)?.let { card to it }
            } ?: throw HistoryMismatch("A key copy doesn't open with the recovery key")
            val (copy, key) = opened
            val ours = copy.account == account && copy.device == card.device && copy.generation == card.generation
            if (!ours || MonthKeys.monthOf(copy.day) != MonthKeys.monthOf(day.day)) {
                throw HistoryMismatch("A key copy is for another month")
            }
            keys[copy.key] = ReadKey(copy.day, key)
        }
    }

    /**
     * Checks [day]'s blocks, each signed by its card's phone, opened with a key from [copies] and, from an older
     * generation, adopted by the card of [generation], and hands each block's points but a summary's to [take] once
     * it passed, so a day of many blocks never sits in memory whole. Returns the day keys of its blocks by key ID.
     */
    fun day(
        day: StoredDay,
        generation: Int,
        cards: Map<Int, Card>,
        take: (List<BlockPoint>) -> Unit
    ): Map<String, ReadKey> {
        val adopted = day.adoption?.let { adoption ->
            ColotaObjects.adoptedBlocks(adoption, cards.getValue(generation), day.day)
                ?: throw HistoryMismatch("An adoption isn't signed by the current phone")
        }.orEmpty()
        for (entry in day.inventory) {
            val bytes = entry.block ?: throw HistoryMismatch("A block was not sent")
            val card = cards[entry.generation] ?: throw HistoryMismatch("A block has no card")
            if (ColotaObjects.hash(bytes) != entry.hash) throw HistoryMismatch("A block doesn't match its hash")
            val (header, plaintext) = ColotaObjects.openBlock(bytes, decode(card.sign)) { keys[it]?.bytes }
                ?: throw HistoryMismatch("A block doesn't open")
            val matches = header.account == account && header.device == card.device &&
                header.generation == entry.generation && header.day == day.day && header.series == entry.series &&
                header.first == entry.first && header.last == entry.last && header.key == entry.key
            if (!matches) throw HistoryMismatch("A block doesn't match its listing")
            // Only the current phone vouches for blocks of earlier phones, which a server could bring back.
            if (entry.generation < generation && entry.hash !in adopted) throw HistoryMismatch("A block isn't adopted")
            // A summary repeats points of the day's other blocks, thinned.
            if (header.kind != BlockHeader.SUMMARY) take(pointsOf(plaintext))
        }
        return day.inventory.associate { it.key to keys.getValue(it.key) }
    }

    private fun pointsOf(plaintext: ByteArray): List<BlockPoint> {
        val points = try {
            BlockPoints.decode(BlockPoints.unpack(plaintext))
        } catch (e: IllegalArgumentException) {
            throw HistoryMismatch("A block's points don't read")
        }
        if (points.any { it.time !in 0 until SECONDS_PER_DAY }) throw HistoryMismatch("A point lies outside its day")
        return points
    }

    private fun base64(bytes: ByteArray) = Base64.getEncoder().encodeToString(bytes)

    private fun decode(text: String) = Base64.getDecoder().decode(text)
}
