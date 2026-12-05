/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

package com.Colota.sync.colota

import org.bouncycastle.crypto.digests.SHA256Digest
import org.bouncycastle.crypto.generators.Argon2BytesGenerator
import org.bouncycastle.crypto.generators.HKDFBytesGenerator
import org.bouncycastle.crypto.params.Argon2Parameters
import org.bouncycastle.crypto.params.HKDFParameters
import java.security.MessageDigest
import java.security.SecureRandom
import java.text.Normalizer
import java.util.Locale
import javax.crypto.Cipher
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec

/**
 * The login and unlock keys of `apps/server/FORMATS.md`, from one Argon2id run over the password salted by the email.
 * The login key goes to the server in place of the password; the unlock key wraps the recovery seed and stays here.
 */
class PasswordKeys private constructor(val login: ByteArray, private val unlock: ByteArray) {

    companion object {
        private const val KEY_BYTES = 32
        private const val IV_BYTES = 12

        /** Takes about a second and 64 MiB, so call it off the main thread. */
        fun derive(password: String, email: String): PasswordKeys {
            val salt = MessageDigest.getInstance("SHA-256")
                .digest("colota/password/v1:${email.lowercase(Locale.ROOT)}".toByteArray())
            val params = Argon2Parameters.Builder(Argon2Parameters.ARGON2_id)
                .withVersion(Argon2Parameters.ARGON2_VERSION_13)
                .withMemoryAsKB(65536)
                .withIterations(3)
                .withParallelism(4)
                .withSalt(salt)
                .build()
            val input = Normalizer.normalize(password, Normalizer.Form.NFC).toByteArray()
            val bytes = ByteArray(KEY_BYTES)
            try {
                Argon2BytesGenerator().apply { init(params) }.generateBytes(input, bytes)
                return PasswordKeys(hkdf(bytes, "colota/login/v1"), hkdf(bytes, "colota/unlock/v1"))
            } finally {
                input.fill(0)
                bytes.fill(0)
            }
        }

        private fun hkdf(input: ByteArray, info: String): ByteArray {
            val hkdf = HKDFBytesGenerator(SHA256Digest())
            hkdf.init(HKDFParameters(input, null, info.toByteArray()))
            return ByteArray(KEY_BYTES).also { hkdf.generateBytes(it, 0, it.size) }
        }
    }

    /** The 60-byte wrapped key: [recoverySeed] under the unlock key, bound to the account's 16 raw bytes. */
    fun wrap(recoverySeed: ByteArray, account: ByteArray): ByteArray {
        val iv = ByteArray(IV_BYTES).also(SecureRandom()::nextBytes)
        val cipher = Cipher.getInstance("AES/GCM/NoPadding").apply {
            init(Cipher.ENCRYPT_MODE, SecretKeySpec(unlock, "AES"), GCMParameterSpec(128, iv))
            updateAAD(Signed.frame(listOf("colota/wrapped-key/v1".toByteArray(), account)))
        }
        return iv + cipher.doFinal(recoverySeed)
    }

    /** Overwrites both keys once they are sent and used. */
    fun clear() {
        login.fill(0)
        unlock.fill(0)
    }
}
