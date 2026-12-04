/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

package com.Colota.sync.colota

import org.bouncycastle.crypto.digests.SHA256Digest
import org.bouncycastle.crypto.generators.HKDFBytesGenerator
import org.bouncycastle.crypto.params.HKDFParameters
import java.security.MessageDigest
import java.text.Normalizer
import java.util.Locale

/** The account's recovery words: 32 random bytes as 24 BIP-39 English words, and the root and recovery keys they make. */
object RecoveryWords {

    private const val ENTROPY_BYTES = 32
    private const val KEY_BYTES = 32
    private const val WORDS = 24
    private const val BITS_PER_WORD = 11

    private val list: List<String> by lazy {
        // Absolute, since R8 moves this class out of its package and a relative name would then miss.
        val words = RecoveryWords::class.java.getResourceAsStream("/com/Colota/sync/colota/bip39-english.txt")!!
            .bufferedReader().use { it.readLines() }
        check(words.size == 2048) { "BIP-39 word list has ${words.size} words" }
        words
    }
    private val index: Map<String, Int> by lazy { list.withIndex().associate { (i, word) -> word to i } }
    private val separators = Regex("\\P{L}+")
    private val marks = Regex("\\p{M}")

    fun encode(entropy: ByteArray): List<String> {
        require(entropy.size == ENTROPY_BYTES) { "Recovery words need $ENTROPY_BYTES bytes" }
        val bits = entropy + checksum(entropy)
        return List(WORDS) { word ->
            var value = 0
            for (bit in word * BITS_PER_WORD until (word + 1) * BITS_PER_WORD) {
                value = (value shl 1) or ((bits[bit / 8].toInt() shr (7 - bit % 8)) and 1)
            }
            list[value]
        }
    }

    /**
     * The words in [text], lower case; anything but a letter separates them, so commas and numbering don't count. Marks
     * are dropped, so a Turkish keyboard's capital İ reads as i and full-width letters as plain ones.
     */
    fun split(text: String): List<String> =
        Normalizer.normalize(text.lowercase(Locale.ROOT), Normalizer.Form.NFKD).replace(marks, "")
            .split(separators).filter { it.isNotEmpty() }

    fun unknown(words: List<String>): List<String> = words.filterNot { it in index }

    /** The 32 bytes, or null unless [text] holds 24 words of the list with the right checksum, as [split] reads them. */
    fun decode(text: String): ByteArray? {
        val words = split(text)
        if (words.size != WORDS) return null
        val bits = ByteArray(ENTROPY_BYTES + 1)
        for ((word, value) in words.map { index[it] ?: return null }.withIndex()) {
            for (i in 0 until BITS_PER_WORD) {
                if ((value shr (BITS_PER_WORD - 1 - i)) and 1 == 1) {
                    val bit = word * BITS_PER_WORD + i
                    bits[bit / 8] = (bits[bit / 8].toInt() or (0x80 ushr (bit % 8))).toByte()
                }
            }
        }
        val entropy = bits.copyOf(ENTROPY_BYTES)
        return entropy.takeIf { bits[ENTROPY_BYTES] == checksum(entropy) }
    }

    /** The account's 32-byte Ed25519 root seed. */
    fun rootSeed(entropy: ByteArray) = derive(entropy, "colota/root/v1")

    /** The 32-byte seed of the account's X-Wing recovery key. */
    fun recoverySeed(entropy: ByteArray) = derive(entropy, "colota/recovery/v1")

    private fun checksum(entropy: ByteArray) = MessageDigest.getInstance("SHA-256").digest(entropy)[0]

    private fun derive(entropy: ByteArray, label: String): ByteArray {
        require(entropy.size == ENTROPY_BYTES) { "Recovery words need $ENTROPY_BYTES bytes" }
        val hkdf = HKDFBytesGenerator(SHA256Digest())
        hkdf.init(HKDFParameters(entropy, null, label.toByteArray()))
        return ByteArray(KEY_BYTES).also { hkdf.generateBytes(it, 0, it.size) }
    }
}
