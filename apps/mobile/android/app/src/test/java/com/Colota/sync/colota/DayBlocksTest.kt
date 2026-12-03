package com.Colota.sync.colota

import com.Colota.sync.colota.BlockHeader.Companion.DAY
import com.Colota.sync.colota.BlockHeader.Companion.SYNC
import org.bouncycastle.crypto.params.Ed25519PrivateKeyParameters
import org.bouncycastle.crypto.params.X25519PrivateKeyParameters
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.Base64
import kotlin.random.Random

class DayBlocksTest {

    private val day = 20787

    @Test
    fun `points above every block are new and go into one sync block in time order`() {
        val next = DayBlocks.next(false, listOf(stored(1, 3)), points(1..3) + point(500, 4) + point(400, 5))!!

        assertEquals(SYNC, next.kind)
        assertEquals(listOf(400 to 5, 500 to 4), next.points.map { it.time to it.upload })
        assertEquals(emptyList<String>(), next.replaces)
    }

    @Test
    fun `nothing is planned while a block is unsent, so its bytes reach the server before anything replaces them`() {
        val unsent = stored(1, 3).copy(stored = false)
        assertNull(DayBlocks.next(false, listOf(unsent), points(1..4)))
        assertNull(DayBlocks.next(true, listOf(unsent), points(1..3)))
    }

    @Test
    fun `120 stored singles become one block that names exactly them, an earlier combined block stays out`() {
        val combined = stored(1, 50).copy(hash = "c", combined = true)
        val singles = (51..170).map { stored(it, it) }
        val next = DayBlocks.next(false, listOf(combined) + singles, points(1..170))!!

        assertEquals(singles.map { it.hash }, next.replaces)
        assertEquals((51..170).toList(), next.points.map { it.upload })
    }

    @Test
    fun `fewer than 120 singles wait, so a day isn't resealed on every pass`() {
        assertNull(DayBlocks.next(false, (1..119).map { stored(it, it) }, points(1..119)))
    }

    @Test
    fun `blocks whose points this phone no longer holds are never replaced, since that would delete them`() {
        val singles = (1..120).map { stored(it, it) }
        val missingOne = points(1..120).filter { it.upload != 7 }

        assertNull(DayBlocks.next(false, singles, missingOne))
        assertNull(DayBlocks.next(true, singles, missingOne))
        val late = DayBlocks.next(true, singles, missingOne + point(86_000, 121))!!
        assertEquals(SYNC to listOf(121), late.kind to late.points.map { it.upload })
    }

    @Test
    fun `a single that lost a point doesn't stop the singles after it from combining`() {
        val singles = (1..127).map { stored(it, it) }
        val next = DayBlocks.next(false, singles, points(1..127).filter { it.upload != 7 })!!

        assertEquals((8..127).map { "$it" }, next.replaces)
    }

    @Test
    fun `a used-twice or zero upload number fails loud, since the count would hide a lost point behind it`() {
        val twice = points(1..3).filter { it.upload != 2 } + point(40, 3)
        assertThrows(IllegalArgumentException::class.java) { DayBlocks.next(false, listOf(stored(1, 3)), twice) }
        assertThrows(IllegalArgumentException::class.java) { DayBlocks.next(false, emptyList(), listOf(point(10, 0))) }
    }

    @Test
    fun `a day that is over gets one day block with every point, replacing all its blocks`() {
        val blocks = listOf(stored(1, 2).copy(hash = "c", combined = true), stored(3, 3))
        val next = DayBlocks.next(true, blocks, points(1..3) + point(5, 4))!!

        assertEquals(DAY, next.kind)
        assertEquals(listOf("c", "3"), next.replaces)
        assertEquals(1 to 4, next.first to next.last)
    }

    @Test
    fun `an older day without blocks gets its day block at once and a finished day gets nothing more`() {
        val backfill = DayBlocks.next(true, emptyList(), points(1..2))!!
        assertEquals(DAY to emptyList<String>(), backfill.kind to backfill.replaces)

        assertNull(DayBlocks.next(true, listOf(stored(1, 2).copy(kind = DAY)), points(1..2)))
        assertNull(DayBlocks.next(true, emptyList(), emptyList()))
    }

    @Test
    fun `a point arriving after the day block gets a new day block that replaces it`() {
        val final = stored(1, 2).copy(hash = "d", kind = DAY)
        val next = DayBlocks.next(true, listOf(final), points(1..2) + point(86_399, 3))!!

        assertEquals(DAY to listOf("d"), next.kind to next.replaces)
        assertEquals(3, next.last)
    }

    @Test
    fun `the day is over an hour after UTC midnight, so points from just before it still go into sync blocks`() {
        val midnight = (day + 1L) * 86_400
        assertEquals(false, DayBlocks.isOver(day, midnight + 3599))
        assertEquals(true, DayBlocks.isOver(day, midnight + 3600))
    }

    @Test
    fun `a day of one point every 10 seconds passes the server's overlap rule and never holds more than 120 singles`() {
        val server = mutableMapOf<String, LocalBlock>()
        val kept = mutableListOf<BlockPoint>()
        var most = 0
        fun pass(dayOver: Boolean) {
            while (true) {
                val next = DayBlocks.next(dayOver, server.values.toList(), kept) ?: return
                val block = LocalBlock(
                    "b${server.size}-${next.first}-${next.last}", next.first, next.last, next.points.size, next.kind,
                    next.replaces.isNotEmpty(), true
                )
                val overlapping = server.values.filter { it.first <= block.last && it.last >= block.first }
                assertTrue(overlapping.all { it.first >= block.first && it.last <= block.last })
                assertEquals(overlapping.map { it.hash }.sorted(), next.replaces.sorted())
                next.replaces.forEach(server::remove)
                server[block.hash] = block
                most = maxOf(most, server.size)
            }
        }

        for (i in 1..8640) {
            kept += point((i - 1) * 10, i)
            pass(false)
        }
        assertTrue("$most blocks", most <= 8640 / DayBlocks.SINGLES_PER_COMBINE - 1 + DayBlocks.SINGLES_PER_COMBINE)
        pass(true)

        val final = server.values.single()
        assertEquals(DAY to 8640, final.kind to final.count)
    }

    @Test
    fun `an edited point gets a day block that replaces the day, finished or not, unless that would lose a point`() {
        val final = stored(1, 2).copy(hash = "d", kind = DAY)
        val again = DayBlocks.next(true, listOf(final), points(1..2), edited = true)!!
        assertEquals(DAY to listOf("d"), again.kind to again.replaces)

        val today = DayBlocks.next(false, listOf(stored(1, 1), stored(2, 2)), points(1..2), edited = true)!!
        assertEquals(DAY to listOf("1", "2"), today.kind to today.replaces)

        assertNull(DayBlocks.next(false, listOf(stored(1, 2)), points(1..1), edited = true))
    }

    @Test
    fun `a day of one point a second fits into one day block`() {
        val random = Random(7)
        var lat = 481_234_567
        var lon = 115_678_901
        val points = (0 until 86_400).map { time ->
            lat += random.nextInt(-300, 300)
            lon += random.nextInt(-300, 300)
            BlockPoint(
                time, lat, lon, random.nextInt(3, 30), 520 + random.nextInt(-3, 4), random.nextInt(0, 400),
                random.nextInt(0, 3600), 100 - time / 1000, 1, "Europe/Berlin", null, time + 1
            )
        }
        val next = DayBlocks.next(true, emptyList(), points)!!

        DayBlocks.seal(next, card, ColotaObjects.newSeries(), day, ColotaObjects.newDayKey(), 1_796_026_800, signSeed)
    }

    @Test
    fun `a sealed block and its key copies open with the card's keys to the planned header and points`() {
        val key = ColotaObjects.newDayKey()
        val series = ColotaObjects.newSeries()
        val next = DayBlocks.next(false, emptyList(), listOf(point(60, 1), point(30, 2)))!!

        val block = DayBlocks.seal(next, card, series, day, key, 1_796_026_800, signSeed)
        val (header, plaintext) = ColotaObjects.openBlock(block, b64(card.sign)) { if (it == key.id) key.bytes else null }!!
        assertEquals(
            BlockHeader(card.account, card.device, 1, series, day, 1, 2, SYNC, key.id, emptyList(), 1_796_026_800),
            header
        )
        assertEquals(next.points, BlockPoints.decode(BlockPoints.unpack(plaintext)))

        for ((copy, reader) in DayBlocks.keyCopies(card, day, key, signSeed).zip(listOf(kemPrivate, recoveryPrivate))) {
            val (copyHeader, dayKey) = ColotaObjects.openKeyCopy(copy, b64(card.sign), reader)!!
            assertEquals(day to key.id, copyHeader.day to copyHeader.key)
            assertTrue(dayKey.contentEquals(key.bytes))
        }
    }

    @Test
    fun `a point outside its UTC day is refused, since nobody after the phone can check its time`() {
        val next = NextBlock(SYNC, listOf(point(86_400, 1)), emptyList())
        assertThrows(IllegalArgumentException::class.java) {
            DayBlocks.seal(next, card, ColotaObjects.newSeries(), day, ColotaObjects.newDayKey(), 1_796_026_800, signSeed)
        }
    }

    private val signSeed = Random(1).nextBytes(32)
    private val kemPrivate = Random(2).nextBytes(32)
    private val recoveryPrivate = Random(3).nextBytes(32)
    private val card = Card(
        account = base64(Random(4).nextBytes(16)), device = base64(Random(5).nextBytes(16)), generation = 1,
        root = base64(Random(6).nextBytes(32)), recovery = x25519Public(recoveryPrivate), kem = x25519Public(kemPrivate),
        sign = base64(Ed25519PrivateKeyParameters(signSeed, 0).generatePublicKey().encoded)
    )

    private fun stored(first: Int, last: Int) =
        LocalBlock("$first", first, last, last - first + 1, SYNC, combined = false, stored = true)

    private fun points(uploads: IntRange) = uploads.map { point(it * 10, it) }

    private fun point(time: Int, upload: Int) = BlockPoint(
        time, 481_234_567 + time, 115_678_901, 5, 520, 120, 900, 80, 1, "Europe/Berlin", null, upload
    )

    private fun x25519Public(private: ByteArray) = base64(X25519PrivateKeyParameters(private, 0).generatePublicKey().encoded)

    private fun base64(bytes: ByteArray) = Base64.getEncoder().encodeToString(bytes)

    private fun b64(text: String) = Base64.getDecoder().decode(text)
}
