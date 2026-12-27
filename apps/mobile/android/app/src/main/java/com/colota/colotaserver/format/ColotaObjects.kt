/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

package com.Colota.colotaserver.format

import androidx.annotation.VisibleForTesting
import com.Colota.colotaserver.keys.SeedKeys
import org.json.JSONException
import org.json.JSONObject
import java.nio.ByteBuffer
import java.nio.charset.CharacterCodingException
import java.security.GeneralSecurityException
import java.security.MessageDigest
import java.security.SecureRandom
import java.util.Base64
import javax.crypto.Cipher
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec

data class BlockHeader(
    val account: String,
    val device: String,
    val series: String,
    val day: Int,
    val first: Int,
    val last: Int,
    val kind: String,
    val replaces: List<String>,
    val sealed: Long
) {
    fun toJson() = Signed.exactJson(
        "v" to 2, "account" to account, "device" to device, "series" to series, "day" to day, "first" to first,
        "last" to last, "kind" to kind, "replaces" to replaces, "sealed" to sealed
    )

    companion object {
        const val SYNC = "sync"
        const val DAY = "day"
        const val SUMMARY = "summary"

        /** The header only if `json` is its one exact form, so this phone reads a header as the server did. */
        fun fromJson(json: ByteArray): BlockHeader? = try {
            val it = JSONObject(String(json))
            val replaces = it.getJSONArray("replaces")
            BlockHeader(
                it.getString("account"), it.getString("device"), it.getString("series"), it.getInt("day"),
                it.getInt("first"), it.getInt("last"), it.getString("kind"),
                List(replaces.length()) { i -> replaces.getString(i) }, it.getLong("sealed")
            ).takeIf { header -> header.toJson().contentEquals(json) }
        } catch (e: JSONException) {
            null
        } catch (e: IllegalArgumentException) {
            null
        }
    }
}

/** A live block's header, as FORMATS.md's Live Link describes it; [link] is the link's 16 bytes in base64. */
data class LiveHeader(val link: String, val day: Int, val sealed: Long) {
    fun toJson() = Signed.exactJson("v" to 1, "link" to link, "day" to day, "sealed" to sealed)
}

/**
 * Blocks, the answer to a browser's unlock request, the device status, the places list, the trip edits and a trash
 * entry, byte for byte as `apps/server/FORMATS.md` describes them.
 */
object ColotaObjects {

    private const val BLOCK = "colota/block/v2"
    private const val PHONE_UNLOCK = "colota/phone-unlock/v2"
    private const val LIVE = "colota/live/v1"
    private const val DEVICE_STATUS = "colota/device-status/v1"
    private const val PLACES = "colota/places/v1"
    private const val TRIP_EDITS = "colota/trip-edits/v1"
    private const val TRASH = "colota/trash/v1"
    private const val MIN_LIST = 1024
    private const val MAX_LIST = 256 * 1024
    private const val IV_BYTES = 12
    internal const val KEY_BYTES = 32
    private val random = SecureRandom()

    /** 16 random bytes in base64: an account, phone or series ID. */
    fun newId(): String = Base64.getEncoder().encodeToString(randomBytes(16))

    /** The SHA-256 of a block's bytes, the name the server stores and answers it by. */
    fun hash(block: ByteArray): String =
        Base64.getEncoder().encodeToString(MessageDigest.getInstance("SHA-256").digest(block))

    fun randomBytes(size: Int): ByteArray = ByteArray(size).also(random::nextBytes)

    private fun aesGcm(mode: Int, key: ByteArray, iv: ByteArray, aad: ByteArray) =
        Cipher.getInstance("AES/GCM/NoPadding").apply {
            init(mode, SecretKeySpec(key, "AES"), GCMParameterSpec(128, iv))
            updateAAD(aad)
        }

    private fun blockAad(json: ByteArray) = Signed.frame(listOf(BLOCK.toByteArray(), json))

    /** `blockKey` is `SeedKeys.block`. Every block gets a fresh IV, since one key seals them all. */
    fun sealBlock(header: BlockHeader, plaintext: ByteArray, blockKey: ByteArray): ByteArray =
        sealBlock(header, plaintext, blockKey, randomBytes(IV_BYTES))

    @VisibleForTesting
    internal fun sealBlock(header: BlockHeader, plaintext: ByteArray, blockKey: ByteArray, iv: ByteArray): ByteArray =
        seal(BLOCK, header.toJson(), plaintext, blockKey, iv)

    /** Every block gets a fresh IV, since one key seals all of a link's blocks. */
    fun sealLive(header: LiveHeader, plaintext: ByteArray, key: ByteArray): ByteArray =
        sealLive(header, plaintext, key, randomBytes(IV_BYTES))

    @VisibleForTesting
    internal fun sealLive(header: LiveHeader, plaintext: ByteArray, key: ByteArray, iv: ByteArray): ByteArray =
        seal(LIVE, header.toJson(), plaintext, key, iv)

    /** `frame([json, iv, ciphertext])` under [key], with `frame([label, json])` as additional data. */
    private fun seal(label: String, json: ByteArray, plaintext: ByteArray, key: ByteArray, iv: ByteArray): ByteArray {
        require(key.size == KEY_BYTES && iv.size == IV_BYTES) { "Wrong key or IV size" }
        val aad = Signed.frame(listOf(label.toByteArray(), json))
        return Signed.frame(listOf(json, iv, aesGcm(Cipher.ENCRYPT_MODE, key, iv, aad).doFinal(plaintext)))
    }

    /** The header and the padded plaintext, or null unless the block is in its exact form and `blockKey` opens it. */
    fun openBlock(bytes: ByteArray, blockKey: ByteArray): Pair<BlockHeader, ByteArray>? {
        val (json, iv, sealed) = Signed.unframe(bytes, 3) ?: return null
        val header = BlockHeader.fromJson(json) ?: return null
        if (iv.size != IV_BYTES || blockKey.size != KEY_BYTES) return null
        return try {
            header to aesGcm(Cipher.DECRYPT_MODE, blockKey, iv, blockAad(json)).doFinal(sealed)
        } catch (e: GeneralSecurityException) {
            null
        }
    }

    /** The phone's [DeviceStatus.plaintext] for server device [id], under the block key and bound to that device. */
    fun sealStatus(id: String, plaintext: ByteArray, blockKey: ByteArray): ByteArray =
        sealStatus(id, plaintext, blockKey, randomBytes(IV_BYTES))

    @VisibleForTesting
    internal fun sealStatus(id: String, plaintext: ByteArray, blockKey: ByteArray, iv: ByteArray): ByteArray {
        require(blockKey.size == KEY_BYTES && plaintext.size == DeviceStatus.SIZE && iv.size == IV_BYTES) {
            "Wrong size"
        }
        val aad = Signed.frame(listOf(DEVICE_STATUS.toByteArray(), id.toByteArray()))
        return iv + aesGcm(Cipher.ENCRYPT_MODE, blockKey, iv, aad).doFinal(plaintext)
    }

    /** The answer to unlock request `id`: the account's `seed` sealed under the browser's one-time `key`, 60 bytes. */
    fun sealUnlock(id: String, key: ByteArray, seed: ByteArray): ByteArray =
        sealUnlock(id, key, seed, randomBytes(IV_BYTES))

    @VisibleForTesting
    internal fun sealUnlock(id: String, key: ByteArray, seed: ByteArray, iv: ByteArray): ByteArray {
        require(key.size == KEY_BYTES && seed.size == SeedKeys.SEED_BYTES && iv.size == IV_BYTES) { "Wrong size" }
        val aad = Signed.frame(listOf(PHONE_UNLOCK.toByteArray(), id.toByteArray()))
        return iv + aesGcm(Cipher.ENCRYPT_MODE, key, iv, aad).doFinal(seed)
    }

    /**
     * The places list's JSON [list] padded with spaces to a power of two from 1 KiB, under the block key. Throws
     * `IllegalArgumentException` past 256 KiB.
     */
    fun sealPlaces(list: String, blockKey: ByteArray): ByteArray = sealPlaces(list, blockKey, randomBytes(IV_BYTES))

    @VisibleForTesting
    internal fun sealPlaces(list: String, blockKey: ByteArray, iv: ByteArray): ByteArray =
        sealList(listOf(PLACES), list, blockKey, iv)

    /** The JSON of a sealed places list without its padding, or null unless [blockKey] opens it to UTF-8 text. */
    fun openPlaces(sealed: ByteArray, blockKey: ByteArray): String? = openList(listOf(PLACES), sealed, blockKey)

    fun sealTripEdits(list: String, blockKey: ByteArray): ByteArray =
        sealTripEdits(list, blockKey, randomBytes(IV_BYTES))

    @VisibleForTesting
    internal fun sealTripEdits(list: String, blockKey: ByteArray, iv: ByteArray): ByteArray =
        sealList(listOf(TRIP_EDITS), list, blockKey, iv)

    fun openTripEdits(sealed: ByteArray, blockKey: ByteArray): String? = openList(listOf(TRIP_EDITS), sealed, blockKey)

    /** The JSON [content] of trash entry [id], bound to that ID. */
    fun sealTrash(id: String, content: String, blockKey: ByteArray): ByteArray =
        sealTrash(id, content, blockKey, randomBytes(IV_BYTES))

    @VisibleForTesting
    internal fun sealTrash(id: String, content: String, blockKey: ByteArray, iv: ByteArray): ByteArray =
        sealList(listOf(TRASH, id), content, blockKey, iv)

    /** The JSON of trash entry [id] without its padding, or null unless [blockKey] opens it to UTF-8 text. */
    fun openTrash(id: String, sealed: ByteArray, blockKey: ByteArray): String? =
        openList(listOf(TRASH, id), sealed, blockKey)

    private fun sealList(label: List<String>, list: String, blockKey: ByteArray, iv: ByteArray): ByteArray {
        val json = list.toByteArray(Charsets.UTF_8)
        var size = MIN_LIST
        while (size < json.size) size *= 2
        require(size <= MAX_LIST) { "The list is too long" }
        require(blockKey.size == KEY_BYTES && iv.size == IV_BYTES) { "Wrong size" }
        val plaintext = ByteArray(size) { ' '.code.toByte() }
        json.copyInto(plaintext)
        val aad = Signed.frame(label.map { it.toByteArray() })
        return iv + aesGcm(Cipher.ENCRYPT_MODE, blockKey, iv, aad).doFinal(plaintext)
    }

    private fun openList(label: List<String>, sealed: ByteArray, blockKey: ByteArray): String? {
        if (sealed.size <= IV_BYTES || blockKey.size != KEY_BYTES) return null
        val iv = sealed.copyOfRange(0, IV_BYTES)
        val aad = Signed.frame(label.map { it.toByteArray() })
        return try {
            val cipher = aesGcm(Cipher.DECRYPT_MODE, blockKey, iv, aad)
            val plaintext = cipher.doFinal(sealed, IV_BYTES, sealed.size - IV_BYTES)
            Charsets.UTF_8.newDecoder().decode(ByteBuffer.wrap(plaintext)).toString().trimEnd(' ')
        } catch (e: GeneralSecurityException) {
            null
        } catch (e: CharacterCodingException) {
            null
        }
    }
}
