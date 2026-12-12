package com.Colota.colotaserver.keys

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
    private val seed = Random(3).nextBytes(32)
    private val keyCheck = SeedKeys.keyCheck(seed)

    @Test
    fun `the seed and its block key come back as saved, the file holds neither in the clear`() {
        colotaKeys.saveSeed(seed)

        assertArrayEquals(seed, colotaKeys.seed())
        assertArrayEquals(SeedKeys.block(seed), colotaKeys.blockKey(keyCheck))
        val file = prefs.all.values.joinToString()
        for (secret in listOf(seed, SeedKeys.block(seed))) {
            assertFalse(file.contains(Base64.getEncoder().encodeToString(secret)))
        }
        keystore.keys[ColotaKeys.PHONE_ALIAS] = KeyGenerator.getInstance("AES").apply { init(256) }.generateKey()
        assertNull(colotaKeys.blockKey(keyCheck))
    }

    @Test
    fun `a sync state of another seed gets no block key, so this phone never seals blocks the account can't read`() {
        colotaKeys.saveSeed(seed)

        assertNull(colotaKeys.blockKey(SeedKeys.keyCheck(Random(4).nextBytes(32))))
    }

    @Test
    fun `only the seed's key needs an unlock, so background sync can still seal with the screen locked`() {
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
    fun `a locked phone gets an exception for reading or replacing the seed and keeps it with its block key`() {
        colotaKeys.saveSeed(seed)
        keystore.failures[ColotaKeys.ACCOUNT_ALIAS] = UserNotAuthenticatedException()

        assertThrows(UserNotAuthenticatedException::class.java) { colotaKeys.seed() }
        assertThrows(UserNotAuthenticatedException::class.java) { colotaKeys.saveSeed(Random(4).nextBytes(32)) }
        assertArrayEquals(SeedKeys.block(seed), colotaKeys.blockKey(keyCheck))
        keystore.failures.clear()
        assertArrayEquals(seed, colotaKeys.seed())
    }

    @Test
    fun `a file whose Keystore keys are gone reads as empty, as after a device transfer, and takes new keys`() {
        colotaKeys.saveSeed(seed)
        keystore.keys.clear()

        assertNull(colotaKeys.seed())
        assertNull(colotaKeys.blockKey(keyCheck))
        colotaKeys.saveSeed(seed)
        assertArrayEquals(seed, colotaKeys.seed())
    }

    @Test
    fun `a seed whose Keystore key was invalidated reads as null and can be saved again, the block key stays`() {
        colotaKeys.saveSeed(seed)
        keystore.failures[ColotaKeys.ACCOUNT_ALIAS] = KeyPermanentlyInvalidatedException()

        assertNull(colotaKeys.seed())
        assertArrayEquals(SeedKeys.block(seed), colotaKeys.blockKey(keyCheck))
        colotaKeys.saveSeed(seed)
        assertArrayEquals(seed, colotaKeys.seed())
    }

    @Test
    fun `reading never changes the file, so a read that overlaps a save can't delete what it saved`() {
        colotaKeys.saveSeed(seed)
        val saved = prefs.all.toMap()
        prefs.edit().remove("block").commit()

        assertNull(colotaKeys.blockKey(keyCheck))
        assertEquals(saved["words"], prefs.getString("words", null))
    }

    @Test
    fun `clear removes the entries and both Keystore keys, so an unpaired phone keeps nothing that seals or reads`() {
        colotaKeys.saveSeed(seed)
        colotaKeys.clear()

        assertEquals(emptyMap<String, Any>(), prefs.all)
        assertEquals(emptyMap<String, SecretKey>(), keystore.keys)
    }
}
