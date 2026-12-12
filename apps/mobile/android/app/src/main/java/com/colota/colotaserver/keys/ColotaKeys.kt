/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

package com.Colota.colotaserver.keys

import android.content.Context
import android.content.SharedPreferences
import android.os.Build
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyPermanentlyInvalidatedException
import android.security.keystore.KeyProperties
import com.Colota.util.AppLogger
import java.security.KeyStore
import java.security.MessageDigest
import java.util.Base64
import javax.crypto.AEADBadTagException
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * The account's keys on this phone, each sealed with an AES key that never leaves the Android Keystore. The block key
 * works while the screen is locked, so sync runs in the background. The seed behind the recovery words controls the
 * account and works only for [UNLOCK_SECONDS] after the PIN, pattern, password or a strong biometric; callers ask for
 * one with `BiometricPrompt` or the keyguard first, since a face or Smart Lock unlock may not count. A copy of the file
 * on another phone, after a device transfer, reads as empty there. Reading never writes, so it can't race a save.
 */
class ColotaKeys internal constructor(private val prefs: SharedPreferences, private val keystore: Keystore) {

    internal interface Keystore {
        fun key(alias: String): SecretKey?
        fun create(alias: String, needsUnlock: Boolean): SecretKey
        fun delete(alias: String)
    }

    companion object {
        private const val TAG = "ColotaKeys"
        private const val PREFS_NAME = "colota_server_keys"
        internal const val PHONE_ALIAS = "colota_server_phone"
        internal const val ACCOUNT_ALIAS = "colota_server_account"
        internal const val UNLOCK_SECONDS = 30
        private const val BLOCK = "block"
        private const val WORDS = "words"
        private const val IV_BYTES = 12

        @Volatile
        private var INSTANCE: ColotaKeys? = null

        fun getInstance(context: Context): ColotaKeys = INSTANCE ?: synchronized(this) {
            INSTANCE ?: ColotaKeys(
                context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE),
                AndroidKeystore
            ).also { INSTANCE = it }
        }

        internal fun spec(alias: String, needsUnlock: Boolean): KeyGenParameterSpec {
            val spec = KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
            if (needsUnlock) {
                spec.setUserAuthenticationRequired(true)
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                    spec.setUserAuthenticationParameters(
                        UNLOCK_SECONDS,
                        KeyProperties.AUTH_BIOMETRIC_STRONG or KeyProperties.AUTH_DEVICE_CREDENTIAL
                    )
                } else {
                    @Suppress("DEPRECATION")
                    spec.setUserAuthenticationValidityDurationSeconds(UNLOCK_SECONDS)
                }
            }
            return spec.build()
        }
    }

    /**
     * Stores the account's [seed] and its block key, which sync reads while the screen is locked. Throws
     * `UserNotAuthenticatedException` unless the owner just authenticated, keeping what was stored before, and
     * `InvalidAlgorithmParameterException` without a screen lock.
     */
    @Synchronized
    fun saveSeed(seed: ByteArray) {
        val words = seal(WORDS, ACCOUNT_ALIAS, true, seed)
        val blockKey = SeedKeys.block(seed)
        val stored = blockKey + SeedKeys.keyCheck(seed)
        try {
            val block = seal(BLOCK, PHONE_ALIAS, false, stored)
            check(prefs.edit().putString(WORDS, words).putString(BLOCK, block).commit()) { "Seed not saved" }
        } finally {
            blockKey.fill(0)
            stored.fill(0)
        }
    }

    /**
     * The account's seed, the 32 bytes behind the recovery words, or null when this phone has none, for example after
     * the screen lock was removed, which deletes or invalidates its Keystore key. Throws
     * `UserNotAuthenticatedException` unless the owner just authenticated.
     */
    @Synchronized
    fun seed(): ByteArray? = open(WORDS, ACCOUNT_ALIAS)

    /**
     * The block key of the seed whose key check is [keyCheck], or null when this phone holds none or one of another
     * seed. Throws on a Keystore failure; retry later.
     */
    @Synchronized
    fun blockKey(keyCheck: ByteArray): ByteArray? {
        val stored = open(BLOCK, PHONE_ALIAS) ?: return null
        val ours = MessageDigest.isEqual(stored.copyOfRange(SeedKeys.KEY_BYTES, stored.size), keyCheck)
        return if (ours) stored.copyOf(SeedKeys.KEY_BYTES) else null
    }

    @Synchronized
    fun clear() {
        check(prefs.edit().clear().commit()) { "Keys not cleared" }
        keystore.delete(PHONE_ALIAS)
        keystore.delete(ACCOUNT_ALIAS)
    }

    /** Seals with the alias's key; a new key replaces it only when it is missing or invalidated. */
    private fun seal(name: String, alias: String, needsUnlock: Boolean, bytes: ByteArray): String {
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        try {
            cipher.init(Cipher.ENCRYPT_MODE, keystore.key(alias) ?: keystore.create(alias, needsUnlock))
        } catch (e: KeyPermanentlyInvalidatedException) {
            AppLogger.w(TAG, "Replacing the invalidated Keystore key for $name")
            cipher.init(Cipher.ENCRYPT_MODE, keystore.create(alias, needsUnlock))
        }
        cipher.updateAAD(name.toByteArray())
        return Base64.getEncoder().encodeToString(cipher.iv + cipher.doFinal(bytes))
    }

    private fun open(name: String, alias: String): ByteArray? {
        val stored = prefs.getString(name, null) ?: return null
        return try {
            val key = keystore.key(alias) ?: return null.also { AppLogger.w(TAG, "No Keystore key for $name") }
            val bytes = Base64.getDecoder().decode(stored)
            Cipher.getInstance("AES/GCM/NoPadding").run {
                init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(128, bytes, 0, IV_BYTES))
                updateAAD(name.toByteArray())
                doFinal(bytes, IV_BYTES, bytes.size - IV_BYTES)
            }
        } catch (e: KeyPermanentlyInvalidatedException) {
            AppLogger.w(TAG, "Keystore key for $name was invalidated")
            null
        } catch (e: AEADBadTagException) {
            AppLogger.w(TAG, "$name doesn't open with its Keystore key")
            null
        }
    }

    private object AndroidKeystore : Keystore {
        private const val PROVIDER = "AndroidKeyStore"

        private fun store() = KeyStore.getInstance(PROVIDER).apply { load(null) }

        override fun key(alias: String) = store().getKey(alias, null) as SecretKey?

        override fun create(alias: String, needsUnlock: Boolean): SecretKey =
            KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, PROVIDER)
                .apply { init(spec(alias, needsUnlock)) }
                .generateKey()

        override fun delete(alias: String) = store().deleteEntry(alias)
    }
}
