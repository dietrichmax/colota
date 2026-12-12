/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

package com.Colota.colotaserver.keys

import com.Colota.colotaserver.format.Signed
import com.Colota.colotaserver.keys.SeedKeys.hkdf
import org.bouncycastle.crypto.generators.Argon2BytesGenerator
import org.bouncycastle.crypto.params.Argon2Parameters
import java.security.GeneralSecurityException
import java.security.MessageDigest
import java.security.SecureRandom
import java.text.Normalizer
import java.util.Locale
import javax.crypto.Cipher
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec

/**
 * The login and unlock keys of `apps/server/FORMATS.md`, from one Argon2id run over the password salted by the email.
 * The login key goes to the server in place of the password; the unlock key wraps the account's seed and stays here.
 */
class PasswordKeys private constructor(val login: ByteArray, private val unlock: ByteArray) {

    companion object {
        private const val KEY_BYTES = 32
        private const val IV_BYTES = 12
        private const val WRAPPED_BYTES = 60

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
    }

    /** The 60-byte wrapped seed: [seed] under the unlock key, bound to the account's 16 raw bytes. */
    fun wrap(seed: ByteArray, account: ByteArray): ByteArray {
        val iv = ByteArray(IV_BYTES).also(SecureRandom()::nextBytes)
        return iv + cipher(Cipher.ENCRYPT_MODE, iv, account).doFinal(seed)
    }

    /** The seed [wrap] wrapped for [account], or null when another password or email wrapped it. */
    fun unwrap(wrapped: ByteArray, account: ByteArray): ByteArray? {
        if (wrapped.size != WRAPPED_BYTES) return null
        return try {
            cipher(Cipher.DECRYPT_MODE, wrapped.copyOf(IV_BYTES), account)
                .doFinal(wrapped, IV_BYTES, wrapped.size - IV_BYTES)
        } catch (e: GeneralSecurityException) {
            null
        }
    }

    private fun cipher(mode: Int, iv: ByteArray, account: ByteArray) = Cipher.getInstance("AES/GCM/NoPadding").apply {
        init(mode, SecretKeySpec(unlock, "AES"), GCMParameterSpec(128, iv))
        updateAAD(Signed.frame(listOf("colota/wrapped-key/v2".toByteArray(), account)))
    }

    /** Overwrites both keys once they are sent and used. */
    fun clear() {
        login.fill(0)
        unlock.fill(0)
    }
}
