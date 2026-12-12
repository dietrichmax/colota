package com.Colota.colotaserver

import com.Colota.colotaserver.format.BlockHeader
import com.Colota.colotaserver.format.BlockPoint
import com.Colota.colotaserver.format.BlockPoints
import com.Colota.colotaserver.format.ColotaObjects
import com.Colota.colotaserver.keys.SeedKeys
import java.util.Base64
import kotlin.random.Random

/** An account behind a fixed seed whose phones really seal, as a server hands their blocks out. */
internal class TestAccount(val seed: ByteArray = Random(1).nextBytes(SeedKeys.SEED_BYTES)) {
    val id = base64(Random(2).nextBytes(16))
    val blockKey = SeedKeys.block(seed)
    val keyCheck = SeedKeys.keyCheck(seed)

    /** A phone that recorded to the account under the phone ID [device]. */
    inner class Phone(val device: String = base64(Random(3).nextBytes(16))) {

        /** A block of [day] from [first] on, sealed with [blockKey] for [account]. */
        fun block(
            day: Int,
            first: Int,
            points: List<BlockPoint> = listOf(point(first)),
            account: String = id,
            device: String = this.device,
            blockKey: ByteArray = this@TestAccount.blockKey,
            kind: String = BlockHeader.SYNC
        ): StoredBlock {
            val series = ColotaObjects.newId()
            val header = BlockHeader(
                account, device, series, day, first, first + 60, kind, emptyList(), day * 86_400L
            )
            val block = ColotaObjects.sealBlock(header, BlockPoints.pack(BlockPoints.encode(points)), blockKey)
            return StoredBlock(ColotaObjects.hash(block), this.device, series, first, first + 60, block)
        }
    }

    /** A point [time] seconds into its day with every column known. */
    fun point(time: Int, note: String? = null) =
        BlockPoint(time, 481_371_234, 115_754_321, 5, 520, 1_234, 905, 80, 2, "Europe/Berlin", note, upload = 1)

    private fun base64(bytes: ByteArray) = Base64.getEncoder().encodeToString(bytes)
}
