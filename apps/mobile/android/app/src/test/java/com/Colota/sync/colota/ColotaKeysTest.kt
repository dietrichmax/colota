package com.Colota.sync.colota

import android.content.Context
import android.security.keystore.KeyPermanentlyInvalidatedException
import android.security.keystore.KeyProperties
import android.security.keystore.UserNotAuthenticatedException
import androidx.test.core.app.ApplicationProvider
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import java.util.Base64
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import kotlin.random.Random

/**
 * The Keystore is not in Robolectric, so software AES keys stand in for it. The real one throws the unlock and
 * invalidation exceptions from `Cipher.init`; the fake throws them from `key`, which `open` covers as well.
 */
@RunWith(RobolectricTestRunner::class)
class ColotaKeysTest {

    private class FakeKeystore : ColotaKeys.Keystore {
        val keys = mutableMapOf<String, SecretKey>()
        val failures = mutableMapOf<String, Exception>()

        override fun key(alias: String): SecretKey? {
            failures[alias]?.let { throw it }
            return keys[alias]
        }

        override fun create(alias: String, needsUnlock: Boolean): SecretKey {
            failures.remove(alias)
            return KeyGenerator.getInstance("AES").apply { init(256) }.generateKey().also { keys[alias] = it }
        }

        override fun delete(alias: String) {
            keys.remove(alias)
        }
    }

    private val prefs = ApplicationProvider.getApplicationContext<Context>()
        .getSharedPreferences("colota_server_keys_test", Context.MODE_PRIVATE)
    private val keystore = FakeKeystore()
    private val colotaKeys = ColotaKeys(prefs, keystore)
    private val phoneKeys = PhoneKeys(Random(1).nextBytes(32), Random(2).nextBytes(32))
    private val entropy = Random(3).nextBytes(32)

    @Test
    fun `keys come back as saved, the file holds none in the clear and needs its own Keystore key`() {
        colotaKeys.savePhone(phoneKeys)
        colotaKeys.saveWords(entropy)

        assertArrayEquals(phoneKeys.kem, colotaKeys.phone()!!.kem)
        assertArrayEquals(phoneKeys.sign, colotaKeys.phone()!!.sign)
        assertArrayEquals(entropy, colotaKeys.words())
        val file = prefs.all.values.joinToString()
        for (secret in listOf(phoneKeys.kem, phoneKeys.sign, entropy)) {
            assertFalse(file.contains(Base64.getEncoder().encodeToString(secret)))
        }
        keystore.keys[ColotaKeys.PHONE_ALIAS] = KeyGenerator.getInstance("AES").apply { init(256) }.generateKey()
        assertNull(colotaKeys.phone())
    }

    @Test
    fun `only the words' key needs an unlock, so background sync can still sign with the screen locked`() {
        val words = ColotaKeys.spec(ColotaKeys.ACCOUNT_ALIAS, true)
        assertTrue(words.isUserAuthenticationRequired)
        assertEquals(ColotaKeys.UNLOCK_SECONDS, words.userAuthenticationValidityDurationSeconds)
        assertEquals(
            KeyProperties.AUTH_BIOMETRIC_STRONG or KeyProperties.AUTH_DEVICE_CREDENTIAL,
            words.userAuthenticationType
        )
        assertFalse(ColotaKeys.spec(ColotaKeys.PHONE_ALIAS, false).isUserAuthenticationRequired)
    }

    @Test
    fun `a locked phone gets an exception for reading or replacing the words and keeps them`() {
        colotaKeys.saveWords(entropy)
        keystore.failures[ColotaKeys.ACCOUNT_ALIAS] = UserNotAuthenticatedException()

        assertThrows(UserNotAuthenticatedException::class.java) { colotaKeys.words() }
        assertThrows(UserNotAuthenticatedException::class.java) { colotaKeys.saveWords(Random(4).nextBytes(32)) }
        keystore.failures.clear()
        assertArrayEquals(entropy, colotaKeys.words())
    }

    @Test
    fun `a file whose Keystore keys are gone reads as empty, as after a device transfer, and takes new keys`() {
        colotaKeys.savePhone(phoneKeys)
        colotaKeys.saveWords(entropy)
        keystore.keys.clear()

        assertNull(colotaKeys.phone())
        assertNull(colotaKeys.words())
        colotaKeys.saveWords(entropy)
        assertArrayEquals(entropy, colotaKeys.words())
    }

    @Test
    fun `words whose Keystore key was invalidated read as null and can be saved again, the phone keys stay`() {
        colotaKeys.savePhone(phoneKeys)
        colotaKeys.saveWords(entropy)
        keystore.failures[ColotaKeys.ACCOUNT_ALIAS] = KeyPermanentlyInvalidatedException()

        assertNull(colotaKeys.words())
        assertArrayEquals(phoneKeys.sign, colotaKeys.phone()!!.sign)
        colotaKeys.saveWords(entropy)
        assertArrayEquals(entropy, colotaKeys.words())
    }

    @Test
    fun `reading never changes the file, so a read that overlaps a save can't delete what it saved`() {
        colotaKeys.savePhone(phoneKeys)
        val saved = prefs.all.toMap()
        prefs.edit().remove("kem").commit()

        assertNull(colotaKeys.phone())
        assertEquals(saved["sign"], prefs.getString("sign", null))
    }

    @Test
    fun `an entry moved to another name in the file doesn't open`() {
        colotaKeys.savePhone(phoneKeys)
        prefs.edit().putString("sign", prefs.getString("kem", null)).commit()

        assertNull(colotaKeys.phone())
    }

    @Test
    fun `a day key opens only under its own ID and only with the phone's Keystore key`() {
        colotaKeys.savePhone(phoneKeys)
        val key = ColotaObjects.newDayKey()
        val sealed = colotaKeys.sealDayKey(key)

        assertFalse(sealed.contains(Base64.getEncoder().encodeToString(key.bytes)))
        assertArrayEquals(key.bytes, colotaKeys.openDayKey(key.id, sealed))
        assertNull(colotaKeys.openDayKey(ColotaObjects.newDayKey().id, sealed))
        keystore.keys[ColotaKeys.PHONE_ALIAS] = KeyGenerator.getInstance("AES").apply { init(256) }.generateKey()
        assertNull(colotaKeys.openDayKey(key.id, sealed))
    }

    @Test
    fun `sealing a day key never creates the phone's Keystore key, so an unpaired phone keeps none`() {
        assertThrows(IllegalStateException::class.java) { colotaKeys.sealDayKey(ColotaObjects.newDayKey()) }
        assertEquals(emptyMap<String, SecretKey>(), keystore.keys)
    }

    @Test
    fun `clear removes the entries and both Keystore keys, so an unpaired phone keeps nothing that signs or reads`() {
        colotaKeys.savePhone(phoneKeys)
        colotaKeys.saveWords(entropy)
        colotaKeys.clear()

        assertEquals(emptyMap<String, Any>(), prefs.all)
        assertEquals(emptyMap<String, SecretKey>(), keystore.keys)
    }
}
