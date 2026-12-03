/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

package com.Colota.sync.colota

import android.content.Context
import android.content.SharedPreferences
import android.os.Build
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyPermanentlyInvalidatedException
import android.security.keystore.KeyProperties
import com.Colota.util.AppLogger
import org.bouncycastle.crypto.params.Ed25519PrivateKeyParameters
import java.security.KeyStore
import java.util.Base64
import javax.crypto.AEADBadTagException
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/** `kem` is the 32-byte X-Wing seed, `sign` the 32-byte Ed25519 seed. */
class PhoneKeys(val kem: ByteArray, val sign: ByteArray) {
    /** The public keys as a card carries them, in base64. */
    fun kemPublic(): String = base64(ColotaObjects.readerPublic(kem))

    fun signPublic(): String = base64(Ed25519PrivateKeyParameters(sign, 0).generatePublicKey().encoded)

    /** Whether [card] carries these keys, which a card restored from another phone or account doesn't. */
    fun owns(card: Card) = card.kem == kemPublic() && card.sign == signPublic()

    private fun base64(bytes: ByteArray) = Base64.getEncoder().encodeToString(bytes)
}

/**
 * This phone's Colota Server keys, each sealed with an AES key that never leaves the Android Keystore. The phone's
 * keys work while the screen is locked, so sync runs in the background. The recovery words control the account and
 * work only for [UNLOCK_SECONDS] after the PIN, pattern, password or a strong biometric; callers ask for one with
 * `BiometricPrompt` or the keyguard first, since a face or Smart Lock unlock may not count. A copy of the file on
 * another phone, after a device transfer, reads as empty there. Reading never writes, so it can't race a save.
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
        private const val KEM = "kem"
        private const val SIGN = "sign"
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

    /** Throws on a Keystore failure; retry later. */
    @Synchronized
    fun savePhone(keys: PhoneKeys) {
        val kem = seal(KEM, PHONE_ALIAS, false, keys.kem)
        val sign = seal(SIGN, PHONE_ALIAS, false, keys.sign)
        check(prefs.edit().putString(KEM, kem).putString(SIGN, sign).commit()) { "Phone keys not saved" }
    }

    /** The phone's keys, or null when this phone has none. Throws on a Keystore failure; retry later. */
    @Synchronized
    fun phone(): PhoneKeys? {
        val kem = open(KEM, PHONE_ALIAS) ?: return null
        val sign = open(SIGN, PHONE_ALIAS) ?: return null
        return PhoneKeys(kem, sign)
    }

    /**
     * Stores the 32 bytes behind the recovery words. Throws `UserNotAuthenticatedException` unless the owner just
     * authenticated, keeping the words stored before, and `InvalidAlgorithmParameterException` without a screen lock.
     */
    @Synchronized
    fun saveWords(entropy: ByteArray) {
        check(prefs.edit().putString(WORDS, seal(WORDS, ACCOUNT_ALIAS, true, entropy)).commit()) { "Words not saved" }
    }

    /**
     * The 32 bytes behind the recovery words, or null when this phone has none, for example after the screen lock
     * was removed, which deletes or invalidates their Keystore key. Throws `UserNotAuthenticatedException` unless the
     * owner just authenticated.
     */
    @Synchronized
    fun words(): ByteArray? = open(WORDS, ACCOUNT_ALIAS)

    /**
     * A day key sealed with the phone's Keystore key, for the app database; it opens while the screen is locked. Throws
     * when the phone has no Keystore key, which a day key never creates, so an unpaired phone keeps none.
     */
    @Synchronized
    fun sealDayKey(key: DayKey): String =
        seal(dayKeyName(key.id), checkNotNull(keystore.key(PHONE_ALIAS)) { "No phone key" }, key.bytes)

    /** The day key sealed by [sealDayKey], or null when the phone's Keystore key no longer opens it. */
    @Synchronized
    fun openDayKey(id: String, sealed: String): ByteArray? = open(dayKeyName(id), PHONE_ALIAS, sealed)

    @Synchronized
    fun clear() {
        check(prefs.edit().clear().commit()) { "Keys not cleared" }
        keystore.delete(PHONE_ALIAS)
        keystore.delete(ACCOUNT_ALIAS)
    }

    /** Seals with the alias's key; a new key replaces it only when it is missing or invalidated. */
    private fun seal(name: String, alias: String, needsUnlock: Boolean, bytes: ByteArray): String {
        try {
            keystore.key(alias)?.let { return seal(name, it, bytes) }
        } catch (e: KeyPermanentlyInvalidatedException) {
            AppLogger.w(TAG, "Replacing the invalidated Keystore key for $name")
        }
        return seal(name, keystore.create(alias, needsUnlock), bytes)
    }

    private fun seal(name: String, key: SecretKey, bytes: ByteArray): String {
        val cipher = Cipher.getInstance("AES/GCM/NoPadding").apply {
            init(Cipher.ENCRYPT_MODE, key)
            updateAAD(name.toByteArray())
        }
        return Base64.getEncoder().encodeToString(cipher.iv + cipher.doFinal(bytes))
    }

    private fun open(name: String, alias: String): ByteArray? =
        prefs.getString(name, null)?.let { open(name, alias, it) }

    private fun open(name: String, alias: String, stored: String): ByteArray? {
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

    private fun dayKeyName(id: String) = "day:$id"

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
