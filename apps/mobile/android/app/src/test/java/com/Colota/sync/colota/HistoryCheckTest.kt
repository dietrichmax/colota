package com.Colota.sync.colota

import org.bouncycastle.crypto.params.Ed25519PrivateKeyParameters
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Test
import java.util.Base64
import kotlin.random.Random

/** Every check stands between a hostile server and a history the new phone would adopt and sign for. */
class HistoryCheckTest {

    private val account = TestAccount()
    private val check = HistoryCheck(account.id, account.root, account.recovery, account.recoverySeed)
    private val day = 20787
    private val earlier = account.Phone(1, 10)
    private val current = account.Phone(2, 20)
    private val cards = mapOf(1 to earlier.card, 2 to current.card)

    private fun info(vararg phones: TestAccount.Phone, generation: Int = phones.size) =
        AccountInfo(account.id, generation, phones.map { it.bytes }, null, null, true)

    /** The message pins which check refused, so an earlier one throwing first can't hide a removed check. */
    private fun refuses(message: String, block: () -> Unit) {
        assertEquals(message, assertThrows(HistoryMismatch::class.java) { block() }.message)
    }

    /** The points the check handed over, one list per block. */
    private fun day(blocks: List<StoredBlock>, copies: List<ByteArray>, adoption: ByteArray? = null) =
        buildList { read(StoredDay(day, blocks, copies, adoption)) { add(it) } }

    /** One page of [stored] alone: its copies first, then its blocks. */
    private fun read(stored: StoredDay, take: (List<BlockPoint>) -> Unit = {}): Map<String, ReadKey> {
        check.copies(listOf(stored), cards)
        return check.day(stored, 2, cards, take)
    }

    private fun otherKey() = Base64.getEncoder().encodeToString(
        Ed25519PrivateKeyParameters(Random(5).nextBytes(32), 0).generatePublicKey().encoded
    )

    @Test
    fun `the account's cards are read back by generation`() {
        assertEquals(cards, check.cards(info(earlier, current)))
    }

    @Test
    fun `missing or extra cards are refused, or the server could leave out the phone that last recorded`() {
        refuses("Cards missing") { check.cards(info(earlier, generation = 2)) }
        refuses("Cards missing") { check.cards(info(earlier, current, generation = 1)) }
        refuses("Cards missing") { check.cards(info(generation = 0)) }
    }

    @Test
    fun `a card the words' root key didn't sign is refused, since the server could hand out its own keys`() {
        val forged = account.Phone(1, 10, rootSeed = Random(5).nextBytes(32))
        refuses("A card isn't signed by the words") { check.cards(info(forged)) }
    }

    @Test
    fun `a card for another account, root or recovery key is refused, since the words would sign for it`() {
        refuses("A card is for another account") { check.cards(info(account.Phone(1, 10, account = otherKey()))) }
        refuses("A card is for another account") { check.cards(info(account.Phone(1, 10, root = otherKey()))) }
        refuses("A card is for another account") { check.cards(info(account.Phone(1, 10, recovery = otherKey()))) }
    }

    @Test
    fun `cards out of order are refused, or an earlier phone's card would count as the current one`() {
        refuses("A card is out of order") { check.cards(info(current, earlier)) }
    }

    @Test
    fun `a day of the current phone's blocks passes and hands over its points`() {
        val (block, copy) = current.block(day, 0)

        assertEquals(listOf(listOf(account.point(0))), day(listOf(block), listOf(copy)))
    }

    @Test
    fun `a summary passes the checks of every block but hands over no point, since it repeats the day's others`() {
        val key = ColotaObjects.newDayKey()
        val points = current.sealed(day, 0, key)
        val thinned = BlockPoints.encode(listOf(account.point(0)), listOf(intArrayOf(1), intArrayOf(0)))
        val summary = current.sealed(day, 1, key, plaintext = BlockPoints.pack(thinned), kind = BlockHeader.SUMMARY)

        assertEquals(listOf(listOf(account.point(0))), day(listOf(points, summary), listOf(current.copy(key, day))))
    }

    @Test
    fun `a day's points come block by block, so a day of many blocks never sits in memory whole`() {
        val morning = listOf(account.point(0), account.point(60, note = "Lunch"))
        val (first, firstCopy) = current.block(day, 0, morning)
        val (second, secondCopy) = current.block(day, 3600)

        val blocks = day(listOf(first, second), listOf(firstCopy, secondCopy))

        assertEquals(listOf(morning, listOf(account.point(3600))), blocks)
    }

    @Test
    fun `a day hands back the keys of its blocks only, the ones the new phone copies for its own kem`() {
        val key = ColotaObjects.newDayKey()
        val unused = ColotaObjects.newDayKey()
        val stored = StoredDay(day, listOf(current.sealed(day, 0, key)), listOf(current.copy(key, day), current.copy(unused, day)), null)

        val keys = read(stored)

        val read = keys.mapValues { it.value.day to it.value.bytes.toList() }
        assertEquals(mapOf(key.id to (day to key.bytes.toList())), read)
    }

    @Test
    fun `a month key's copy sent with a later day of the page opens the earlier day's block`() {
        val key = ColotaObjects.newDayKey()
        val earlierDay = StoredDay(day - 1, listOf(current.sealed(day - 1, 3600, key)), emptyList(), null)
        val copyDay = StoredDay(day, listOf(current.sealed(day, 0, key)), listOf(current.copy(key, day)), null)
        check.copies(listOf(earlierDay, copyDay), cards)

        val points = buildList { check.day(earlierDay, 2, cards) { add(it) } }

        assertEquals(listOf(listOf(account.point(3600))), points)
    }

    @Test
    fun `a key read on an earlier page opens a later page's block, which the server sends without its copy`() {
        val key = ColotaObjects.newDayKey()
        read(StoredDay(day - 20, listOf(current.sealed(day - 20, 0, key)), listOf(current.copy(key, day - 20)), null))

        val keys = read(StoredDay(day, listOf(current.sealed(day, 0, key)), emptyList(), null))

        assertEquals(day - 20, keys.getValue(key.id).day)
    }

    @Test
    fun `a point outside its day is refused, or a block could place points in any year`() {
        for (time in listOf(-1, 86_400)) {
            val (block, copy) = current.block(day, 0, listOf(account.point(time)))
            refuses("A point lies outside its day") { day(listOf(block), listOf(copy)) }
        }
    }

    @Test
    fun `a block whose points don't read is refused, so a broken block never lands on the phone`() {
        val key = ColotaObjects.newDayKey()
        val broken = current.sealed(day, 0, key, plaintext = ByteArray(16))
        refuses("A block's points don't read") { day(listOf(broken), listOf(current.copy(key, day))) }
    }

    @Test
    fun `an earlier phone's block counts only while the current phone's adoption lists it`() {
        val (kept, keptCopy) = earlier.block(day, 0)
        val (replaced, replacedCopy) = earlier.block(day, 3600)

        assertEquals(listOf(listOf(account.point(0))), day(listOf(kept), listOf(keptCopy), current.adoption(day, kept)))
        refuses("A block isn't adopted") {
            day(listOf(kept, replaced), listOf(keptCopy, replacedCopy), current.adoption(day, kept))
        }
    }

    @Test
    fun `an adoption by an earlier phone or for another day is refused, since only the current one vouches`() {
        val (block, copy) = earlier.block(day, 0)
        refuses("An adoption isn't signed by the current phone") {
            day(listOf(block), listOf(copy), earlier.adoption(day, block))
        }
        refuses("An adoption isn't signed by the current phone") {
            day(listOf(block), listOf(copy), current.adoption(day + 1, block))
        }
    }

    @Test
    fun `a key copy for another reader is refused, since the words couldn't open the day`() {
        val key = ColotaObjects.newDayKey()
        val copy = current.copy(key, day, reader = ColotaObjects.readerPublic(Random(6).nextBytes(32)))
        refuses("A key copy doesn't open with the recovery key") { day(listOf(current.sealed(day, 0, key)), listOf(copy)) }
    }

    @Test
    fun `a key copy for another month, device, account or generation is refused, or a day key could be moved`() {
        val key = ColotaObjects.newDayKey()
        val block = current.sealed(day, 0, key)
        val copies = listOf(
            current.copy(key, day + 1),
            current.copy(key, day, device = earlier.card.device),
            current.copy(key, day, account = otherKey()),
            current.copy(key, day, generation = 1)
        )
        for (copy in copies) {
            refuses("A key copy is for another month") { day(listOf(block), listOf(copy)) }
        }
    }

    @Test
    fun `a listed block the server didn't send is refused, or its points would go missing unnoticed`() {
        val (block, copy) = current.block(day, 0)
        val unsent = StoredBlock(block.hash, 2, block.series, block.first, block.last, block.key, null)
        refuses("A block was not sent") { day(listOf(unsent), listOf(copy)) }
    }

    @Test
    fun `a block of a generation without a card is refused, since no card vouches for its phone`() {
        val key = ColotaObjects.newDayKey()
        val block = current.sealed(day, 0, key, generation = 3)
        refuses("A block has no card") { day(listOf(block), listOf(current.copy(key, day))) }
    }

    @Test
    fun `a block that doesn't match its hash is refused, or the adoption would vouch for other bytes`() {
        val key = ColotaObjects.newDayKey()
        val listed = current.sealed(day, 0, key)
        val other = current.sealed(day, 0, key)
        val swapped = StoredBlock(listed.hash, 2, other.series, other.first, other.last, key.id, other.block)
        refuses("A block doesn't match its hash") { day(listOf(swapped), listOf(current.copy(key, day))) }
    }

    @Test
    fun `a block another phone signed or without a key copy is refused, since it isn't the card's phone's points`() {
        val key = ColotaObjects.newDayKey()
        val forged = account.Phone(2, 99).sealed(day, 0, key)
        refuses("A block doesn't open") { day(listOf(forged), listOf(current.copy(key, day))) }
        val (block) = current.block(day, 0)
        refuses("A block doesn't open") { day(listOf(block), emptyList()) }
    }

    @Test
    fun `a block whose listing differs from its signed header is refused, since the adoptions vouch for the listing`() {
        val key = ColotaObjects.newDayKey()
        val block = current.sealed(day, 0, key)
        val copy = current.copy(key, day)
        val listings = listOf(
            StoredBlock(block.hash, 2, "other", block.first, block.last, block.key, block.block),
            StoredBlock(block.hash, 2, block.series, 1, block.last, block.key, block.block),
            StoredBlock(block.hash, 2, block.series, block.first, 999, block.key, block.block),
            StoredBlock(block.hash, 2, block.series, block.first, block.last, "other", block.block),
            current.sealed(day, 0, key, generation = 1).let {
                StoredBlock(it.hash, 2, it.series, it.first, it.last, it.key, it.block)
            },
            current.sealed(day + 1, 0, key),
            current.sealed(day, 0, key, account = otherKey()),
            current.sealed(day, 0, key, device = earlier.card.device)
        )
        for (listed in listings) {
            refuses("A block doesn't match its listing") { day(listOf(listed), listOf(copy)) }
        }
    }
}
