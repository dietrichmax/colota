package com.Colota.colotaserver.takeover

import com.Colota.colotaserver.StoredBlock
import com.Colota.colotaserver.StoredDay
import com.Colota.colotaserver.TestAccount
import com.Colota.colotaserver.format.BlockHeader
import com.Colota.colotaserver.format.ColotaObjects
import com.Colota.colotaserver.keys.SeedKeys
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Test
import java.util.Base64
import kotlin.random.Random

/** Every check stands between a hostile server and a history the new phone would keep as the account's. */
class HistoryCheckTest {

    private val account = TestAccount()
    private val check = HistoryCheck(account.id, account.blockKey)
    private val day = 20787
    private val phone = account.Phone()

    /** The message pins which check refused, so an earlier one throwing first can't hide a removed check. */
    private fun refuses(message: String, block: () -> Unit) {
        assertEquals(message, assertThrows(HistoryMismatch::class.java) { block() }.message)
    }

    /** The points the check handed over, one list per block. */
    private fun day(vararg blocks: StoredBlock, of: Int = day) =
        buildList { check.day(StoredDay(of, blocks.toList())) { add(it) } }

    private fun otherId() = Base64.getEncoder().encodeToString(Random(5).nextBytes(16))

    @Test
    fun `a day of the account's blocks passes and hands over its points`() {
        assertEquals(listOf(listOf(account.point(0))), day(phone.block(day, 0)))
    }

    @Test
    fun `blocks of an earlier phone ID pass too, since every phone of the account seals with the same key`() {
        val earlier = account.Phone(otherId())

        assertEquals(listOf(listOf(account.point(0))), day(earlier.block(day, 0)))
    }

    @Test
    fun `a summary passes the checks of every block but hands over no point, since it repeats the day's others`() {
        val thinned = listOf(account.point(0))
        val summary = phone.block(day, 1, thinned, kind = BlockHeader.SUMMARY)

        assertEquals(listOf(listOf(account.point(0))), day(phone.block(day, 0), summary))
    }

    @Test
    fun `a day's points come block by block, so a day of many blocks never sits in memory whole`() {
        val morning = listOf(account.point(0), account.point(60, note = "Lunch"))

        val blocks = day(phone.block(day, 0, morning), phone.block(day, 3600))

        assertEquals(listOf(morning, listOf(account.point(3600))), blocks)
    }

    @Test
    fun `a point outside its day is refused, or a block could place points in any year`() {
        for (time in listOf(-1, 86_400)) {
            refuses("A block's points don't read") { day(phone.block(day, 0, listOf(account.point(time)))) }
        }
    }

    @Test
    fun `a block whose points don't read is refused, so a broken block never lands on the phone`() {
        val header = BlockHeader(account.id, phone.device, "series", day, 0, 60, BlockHeader.SYNC, emptyList(), 0)
        val bytes = ColotaObjects.sealBlock(header, ByteArray(16), account.blockKey)
        val broken = StoredBlock(ColotaObjects.hash(bytes), phone.device, "series", 0, 60, bytes)
        refuses("A block's points don't read") { day(broken) }
    }

    @Test
    fun `a listed block the server didn't send is refused, or its points would go missing unnoticed`() {
        val block = phone.block(day, 0)
        val unsent = StoredBlock(block.hash, block.device, block.series, block.first, block.last, null)
        refuses("A block was not sent") { day(unsent) }
    }

    @Test
    fun `a block that doesn't match its hash is refused, so the listing names the bytes read`() {
        val listed = phone.block(day, 0)
        val other = phone.block(day, 0)
        val swapped = StoredBlock(listed.hash, other.device, other.series, other.first, other.last, other.block)
        refuses("A block doesn't match its hash") { day(swapped) }
    }

    @Test
    fun `a block of another seed is refused, since it isn't the account's points`() {
        refuses("A block doesn't open") { day(phone.block(day, 0, blockKey = SeedKeys.block(Random(6).nextBytes(32)))) }
    }

    @Test
    fun `a block whose listing differs from its sealed header is refused, or the server could move points`() {
        val block = phone.block(day, 0)
        val listings = listOf(
            StoredBlock(block.hash, block.device, "other", block.first, block.last, block.block),
            StoredBlock(block.hash, block.device, block.series, 1, block.last, block.block),
            StoredBlock(block.hash, block.device, block.series, block.first, 999, block.block),
            StoredBlock(block.hash, otherId(), block.series, block.first, block.last, block.block),
            phone.block(day, 0, account = otherId()),
            phone.block(day, 0, device = otherId())
        )
        for (listed in listings) {
            refuses("A block doesn't match its listing") { day(listed) }
        }
        refuses("A block doesn't match its listing") { day(block, of = day + 1) }
    }
}
