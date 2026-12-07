/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

package com.Colota.sync.colota

import androidx.annotation.VisibleForTesting
import org.bouncycastle.crypto.InvalidCipherTextException
import org.bouncycastle.crypto.hpke.HPKE
import org.bouncycastle.pqc.crypto.xwing.XWingPrivateKeyParameters
import org.json.JSONException
import org.json.JSONObject
import java.security.GeneralSecurityException
import java.security.MessageDigest
import java.security.SecureRandom
import java.util.Base64
import javax.crypto.Cipher
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec

/** The public keys of one phone, signed by the account's root key. Keys and IDs are base64. */
data class Card(
    val account: String,
    val device: String,
    val generation: Int,
    val root: String,
    val recovery: String,
    val kem: String,
    val sign: String
) {
    fun toJson() = Signed.exactJson(
        "v" to 1, "account" to account, "device" to device, "generation" to generation, "root" to root,
        "recovery" to recovery, "kem" to kem, "sign" to sign, "signer" to "root"
    )

    fun signed(rootSeed: ByteArray) = Signed.sign("colota/phone/v1", listOf(toJson()), rootSeed)

    companion object {
        /** The card, or null unless `root` signed it in its exact form. */
        fun verify(bytes: ByteArray, root: ByteArray): Card? {
            val (json) = Signed.verify(root, "colota/phone/v1", bytes, 1) ?: return null
            return exactly(json, Card::toJson) {
                Card(
                    it.getString("account"), it.getString("device"), it.getInt("generation"), it.getString("root"),
                    it.getString("recovery"), it.getString("kem"), it.getString("sign")
                )
            }
        }
    }
}

data class BlockHeader(
    val account: String,
    val device: String,
    val generation: Int,
    val series: String,
    val day: Int,
    val first: Int,
    val last: Int,
    val kind: String,
    val key: String,
    val replaces: List<String>,
    val sealed: Long
) {
    fun toJson() = Signed.exactJson(
        "v" to 1, "account" to account, "device" to device, "generation" to generation, "series" to series,
        "day" to day, "first" to first, "last" to last, "kind" to kind, "key" to key, "replaces" to replaces,
        "sealed" to sealed
    )

    companion object {
        const val SYNC = "sync"
        const val DAY = "day"
        const val SUMMARY = "summary"

        fun fromJson(json: ByteArray): BlockHeader? = exactly(json, BlockHeader::toJson) {
            val replaces = it.getJSONArray("replaces")
            BlockHeader(
                it.getString("account"), it.getString("device"), it.getInt("generation"), it.getString("series"),
                it.getInt("day"), it.getInt("first"), it.getInt("last"), it.getString("kind"), it.getString("key"),
                List(replaces.length()) { i -> replaces.getString(i) }, it.getLong("sealed")
            )
        }
    }
}

/** A random AES-256 key and its 16-byte ID, both drawn for one UTC month and one card. */
class DayKey(val id: String, val bytes: ByteArray)

data class KeyCopyHeader(
    val account: String,
    val device: String,
    val generation: Int,
    val key: String,
    val day: Int,
    val reader: String
) {
    fun toJson() = Signed.exactJson(
        "v" to 1, "account" to account, "device" to device, "generation" to generation, "key" to key, "day" to day,
        "reader" to reader
    )

    companion object {
        fun fromJson(json: ByteArray): KeyCopyHeader? = exactly(json, KeyCopyHeader::toJson) {
            KeyCopyHeader(
                it.getString("account"), it.getString("device"), it.getInt("generation"), it.getString("key"),
                it.getInt("day"), it.getString("reader")
            )
        }
    }
}

/** The header only if `json` is its one exact form, so this phone reads signed bytes as the server did. */
private fun <T> exactly(json: ByteArray, write: (T) -> ByteArray, read: (JSONObject) -> T): T? = try {
    read(JSONObject(String(json))).takeIf { write(it).contentEquals(json) }
} catch (e: JSONException) {
    null
} catch (e: IllegalArgumentException) {
    null
}

/** Blocks, key copies and the signed requests, byte for byte as `apps/server/FORMATS.md` describes them. */
object ColotaObjects {

    private const val BLOCK = "colota/block/v1"
    private const val KEY_COPY = "colota/key-copy/v1"
    private const val ADOPTION = "colota/adoption/v1"
    private const val PHONE_UNLOCK = "colota/phone-unlock/v1"
    private const val IV_BYTES = 12
    private const val DAY_KEY_BYTES = 32
    private const val ESEED_BYTES = 64
    private val random = SecureRandom()

    fun newDayKey() = DayKey(Base64.getEncoder().encodeToString(randomBytes(16)), randomBytes(DAY_KEY_BYTES))

    fun newSeries(): String = Base64.getEncoder().encodeToString(randomBytes(16))

    /** The SHA-256 of a block's bytes, the name the server stores and answers it by. */
    fun hash(block: ByteArray): String =
        Base64.getEncoder().encodeToString(MessageDigest.getInstance("SHA-256").digest(block))

    private fun randomBytes(size: Int) = ByteArray(size).also(random::nextBytes)

    private fun hpke() = HPKE(HPKE.mode_base, HPKE.kem_X_WING, HPKE.kdf_HKDF_SHA256, HPKE.aead_AES_GCM256)

    private fun aesGcm(mode: Int, key: ByteArray, iv: ByteArray, header: ByteArray) =
        Cipher.getInstance("AES/GCM/NoPadding").apply {
            init(mode, SecretKeySpec(key, "AES"), GCMParameterSpec(128, iv))
            updateAAD(header)
        }

    /** `signSeed` is the phone's 32-byte Ed25519 key. Every block gets a fresh IV, since a day key seals many. */
    fun sealBlock(header: BlockHeader, plaintext: ByteArray, dayKey: ByteArray, signSeed: ByteArray): ByteArray =
        sealBlock(header, plaintext, dayKey, signSeed, ByteArray(IV_BYTES).also(random::nextBytes))

    @VisibleForTesting
    internal fun sealBlock(
        header: BlockHeader,
        plaintext: ByteArray,
        dayKey: ByteArray,
        signSeed: ByteArray,
        iv: ByteArray
    ): ByteArray {
        require(dayKey.size == DAY_KEY_BYTES && iv.size == IV_BYTES) { "Wrong key or IV size" }
        val json = header.toJson()
        val sealed = aesGcm(Cipher.ENCRYPT_MODE, dayKey, iv, json).doFinal(plaintext)
        return Signed.sign(BLOCK, listOf(json, iv, sealed), signSeed)
    }

    /**
     * The header and the padded plaintext, or null unless `signer` signed the block in its exact form and its day key
     * opens it. `dayKey` finds a key by its ID.
     */
    fun openBlock(bytes: ByteArray, signer: ByteArray, dayKey: (String) -> ByteArray?): Pair<BlockHeader, ByteArray>? {
        val (json, iv, sealed) = Signed.verify(signer, BLOCK, bytes, 3) ?: return null
        val header = BlockHeader.fromJson(json) ?: return null
        val key = dayKey(header.key)?.takeIf { it.size == DAY_KEY_BYTES } ?: return null
        if (iv.size != IV_BYTES) return null
        return try {
            header to aesGcm(Cipher.DECRYPT_MODE, key, iv, json).doFinal(sealed)
        } catch (e: GeneralSecurityException) {
            null
        }
    }

    /** The 1216-byte X-Wing public key of the reader whose 32-byte private seed is `seed`. */
    fun readerPublic(seed: ByteArray): ByteArray = XWingPrivateKeyParameters(seed).publicKeyParameters.encoded

    /** The name a key copy gives its reader: the SHA-256 of the framed public key, in base64. */
    fun readerId(publicKey: ByteArray): String = Base64.getEncoder().encodeToString(
        MessageDigest.getInstance("SHA-256").digest(Signed.frame(listOf("colota/reader/v1".toByteArray(), publicKey)))
    )

    /** `readerPublic` is the reader's X-Wing public key, the one `header.reader` names. */
    fun sealKeyCopy(header: KeyCopyHeader, readerPublic: ByteArray, dayKey: ByteArray, signSeed: ByteArray): ByteArray =
        sealKeyCopy(header, readerPublic, dayKey, signSeed, randomBytes(ESEED_BYTES))

    /** `eseed` is the 64 random bytes X-Wing encapsulates with, fixed only by the test vectors. */
    @VisibleForTesting
    internal fun sealKeyCopy(
        header: KeyCopyHeader,
        readerPublic: ByteArray,
        dayKey: ByteArray,
        signSeed: ByteArray,
        eseed: ByteArray
    ): ByteArray {
        require(dayKey.size == DAY_KEY_BYTES) { "Wrong day key size" }
        require(readerId(readerPublic) == header.reader) { "The header names another reader" }
        val json = header.toJson()
        val hpke = hpke()
        val context = hpke.setupBaseS(hpke.deserializePublicKey(readerPublic), keyCopyInfo(json), eseed)
        val sealed = context.seal(ByteArray(0), dayKey)
        return Signed.sign(KEY_COPY, listOf(json, context.encapsulation, sealed), signSeed)
    }

    /** The answer to unlock request `id`: the recovery `seed` sealed for the browser's one-time X-Wing key. */
    fun sealUnlock(id: String, browserKey: ByteArray, seed: ByteArray): ByteArray =
        sealUnlock(id, browserKey, seed, randomBytes(ESEED_BYTES))

    /** `eseed` is the 64 random bytes X-Wing encapsulates with, fixed only by the test vectors. */
    @VisibleForTesting
    internal fun sealUnlock(id: String, browserKey: ByteArray, seed: ByteArray, eseed: ByteArray): ByteArray {
        val hpke = hpke()
        val info = PHONE_UNLOCK.toByteArray() + id.toByteArray()
        val context = hpke.setupBaseS(hpke.deserializePublicKey(browserKey), info, eseed)
        return Signed.frame(listOf(context.encapsulation, context.seal(ByteArray(0), seed)))
    }

    /**
     * The header and the day key, or null unless `signer` signed the copy in its exact form for the reader whose
     * 32-byte X-Wing seed is `readerSeed`.
     */
    fun openKeyCopy(bytes: ByteArray, signer: ByteArray, readerSeed: ByteArray): Pair<KeyCopyHeader, ByteArray>? {
        val (json, encapsulated, sealed) = Signed.verify(signer, KEY_COPY, bytes, 3) ?: return null
        val header = KeyCopyHeader.fromJson(json) ?: return null
        val readerPublic = readerPublic(readerSeed)
        if (readerId(readerPublic) != header.reader) return null
        val hpke = hpke()
        return try {
            val reader = hpke.deserializePrivateKey(readerSeed, readerPublic)
            val context = hpke.setupBaseR(encapsulated, reader, keyCopyInfo(json))
            val key = context.open(ByteArray(0), sealed)
            if (key.size == DAY_KEY_BYTES) header to key else null
        } catch (e: InvalidCipherTextException) {
            null
        } catch (e: IllegalArgumentException) {
            null
        } catch (e: IllegalStateException) {
            null
        }
    }

    fun adoption(card: Card, day: Int, blocks: List<String>, signSeed: ByteArray) =
        Signed.sign(ADOPTION, listOf(adoptionJson(card, day, blocks.sorted())), signSeed)

    private fun adoptionJson(card: Card, day: Int, blocks: List<String>) = Signed.exactJson(
        "v" to 1, "account" to card.account, "device" to card.device, "generation" to card.generation, "day" to day,
        "blocks" to blocks
    )

    /** The block hashes an adoption lists, or null unless `card` signed it for `day` in its exact form. */
    fun adoptedBlocks(bytes: ByteArray, card: Card, day: Int): List<String>? {
        val (json) = Signed.verify(Base64.getDecoder().decode(card.sign), ADOPTION, bytes, 1) ?: return null
        return exactly(json, { blocks: List<String> -> adoptionJson(card, day, blocks) }) {
            it.getJSONArray("blocks").let { list -> List(list.length()) { i -> list.getString(i) } }
        }
    }

    /** `device` is the server's ID of the device row, from `GET /v1/device`. */
    fun readRequest(account: String, device: String, until: Long, rootSeed: ByteArray) = Signed.sign(
        "colota/read/v1",
        listOf(Signed.exactJson("v" to 1, "account" to account, "device" to device, "until" to until)),
        rootSeed
    )

    fun deleteRequest(card: Card, from: Int, to: Int, until: Long, signSeed: ByteArray) = Signed.sign(
        "colota/delete/v1",
        listOf(
            Signed.exactJson(
                "v" to 1, "account" to card.account, "device" to card.device, "from" to from, "to" to to,
                "until" to until
            )
        ),
        signSeed
    )

    private fun keyCopyInfo(header: ByteArray) =
        KEY_COPY.toByteArray() + MessageDigest.getInstance("SHA-256").digest(header)
}
