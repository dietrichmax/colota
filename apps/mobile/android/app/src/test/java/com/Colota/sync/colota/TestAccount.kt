package com.Colota.sync.colota

import org.bouncycastle.crypto.params.Ed25519PrivateKeyParameters
import java.util.Base64
import kotlin.random.Random

/** An account behind fixed recovery words whose phones really sign and seal, as a server hands their objects out. */
internal class TestAccount(val entropy: ByteArray = Random(1).nextBytes(32)) {
    val id = base64(Random(2).nextBytes(16))
    val rootSeed = RecoveryWords.rootSeed(entropy)
    val recoverySeed = RecoveryWords.recoverySeed(entropy)
    val root: ByteArray = Ed25519PrivateKeyParameters(rootSeed, 0).generatePublicKey().encoded
    val recoveryReader: ByteArray = ColotaObjects.readerPublic(recoverySeed)
    val recovery = base64(recoveryReader)

    /** A phone that recorded to the account as [generation], its card signed by the root key of [rootSeed]. */
    inner class Phone(
        val generation: Int,
        seed: Int,
        rootSeed: ByteArray = this.rootSeed,
        account: String = id,
        recovery: String = this@TestAccount.recovery,
        root: String = base64(Ed25519PrivateKeyParameters(rootSeed, 0).generatePublicKey().encoded)
    ) {
        val keys = PhoneKeys(Random(seed).nextBytes(32), Random(seed + 1).nextBytes(32))
        val card = Card(
            account = account,
            device = base64(Random(seed + 2).nextBytes(16)),
            generation = generation,
            root = root,
            recovery = recovery,
            kem = keys.kemPublic(),
            sign = keys.signPublic()
        )
        val bytes = card.signed(rootSeed)

        /** A block of [day] under a new day key, with the recovery copy the server sends a phone holding the words. */
        fun block(day: Int, first: Int, points: List<BlockPoint> = listOf(point(first))): Pair<StoredBlock, ByteArray> {
            val key = ColotaObjects.newDayKey()
            return sealed(day, first, key, plaintext = BlockPoints.pack(BlockPoints.encode(points))) to copy(key, day)
        }

        fun sealed(
            day: Int,
            first: Int,
            key: DayKey,
            generation: Int = this.generation,
            account: String = id,
            device: String = card.device,
            plaintext: ByteArray = BlockPoints.pack(BlockPoints.encode(listOf(point(first)))),
            kind: String = BlockHeader.SYNC
        ): StoredBlock {
            val series = ColotaObjects.newSeries()
            val header = BlockHeader(
                account, device, generation, series, day, first, first + 60, kind, key.id, emptyList(),
                day * 86_400L
            )
            val block = ColotaObjects.sealBlock(header, plaintext, key.bytes, keys.sign)
            return StoredBlock(ColotaObjects.hash(block), generation, series, first, first + 60, key.id, block)
        }

        fun copy(
            key: DayKey,
            day: Int,
            device: String = card.device,
            reader: ByteArray = recoveryReader,
            account: String = id,
            generation: Int = this.generation
        ): ByteArray =
            ColotaObjects.sealKeyCopy(
                KeyCopyHeader(account, device, generation, key.id, day, ColotaObjects.readerId(reader)),
                reader, key.bytes, keys.sign
            )

        fun adoption(day: Int, vararg blocks: StoredBlock) =
            ColotaObjects.adoption(card, day, blocks.map { it.hash }, keys.sign)
    }

    /** A point [time] seconds into its day with every column known. */
    fun point(time: Int, note: String? = null) =
        BlockPoint(time, 481_371_234, 115_754_321, 5, 520, 1_234, 905, 80, 2, "Europe/Berlin", note, upload = 1)

    private fun base64(bytes: ByteArray) = Base64.getEncoder().encodeToString(bytes)
}
