/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

package com.Colota.colotaserver.keys

import org.bouncycastle.crypto.digests.SHA256Digest
import org.bouncycastle.crypto.generators.HKDFBytesGenerator
import org.bouncycastle.crypto.params.HKDFParameters
import java.security.MessageDigest

/** The keys `apps/server/FORMATS.md` derives from the account's seed, the 32 bytes behind the recovery words. */
object SeedKeys {

    const val SEED_BYTES = 32
    const val KEY_BYTES = 32

    /** Encrypts every block of the account. */
    fun block(seed: ByteArray) = derive(seed, "colota/block/v2")

    /** Kept by the server, so a reader can tell a wrong seed; it says nothing about [block]. */
    fun keyCheck(seed: ByteArray) = derive(seed, "colota/key-check/v2")

    /** Whether [seed] is the one whose key check is [check]. */
    fun matches(seed: ByteArray, check: ByteArray) = MessageDigest.isEqual(keyCheck(seed), check)

    private fun derive(seed: ByteArray, info: String): ByteArray {
        require(seed.size == SEED_BYTES) { "A seed has $SEED_BYTES bytes" }
        return hkdf(seed, info)
    }

    /** HKDF-SHA256 without salt, as every key of `apps/server/FORMATS.md` is derived. */
    internal fun hkdf(input: ByteArray, info: String): ByteArray {
        val hkdf = HKDFBytesGenerator(SHA256Digest())
        hkdf.init(HKDFParameters(input, null, info.toByteArray()))
        return ByteArray(KEY_BYTES).also { hkdf.generateBytes(it, 0, it.size) }
    }
}
