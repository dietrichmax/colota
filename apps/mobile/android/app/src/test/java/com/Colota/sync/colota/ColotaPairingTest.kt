package com.Colota.sync.colota

import android.content.Context
import android.security.keystore.UserNotAuthenticatedException
import androidx.test.core.app.ApplicationProvider
import com.Colota.util.SecureStorageHelper
import com.Colota.util.SecureStorageHelper.Companion.KEY_COLOTA_DEVICE_TOKEN
import com.Colota.util.SecureStorageHelper.Companion.KEY_COLOTA_SERVER_URL
import io.mockk.coEvery
import io.mockk.every
import io.mockk.mockk
import io.mockk.slot
import io.mockk.verify
import kotlinx.coroutines.runBlocking
import org.bouncycastle.crypto.params.Ed25519PrivateKeyParameters
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import java.util.Base64
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey

@RunWith(RobolectricTestRunner::class)
class ColotaPairingTest {

    /** Refuses the account alias until [unlocked], like the Keystore outside the 30 s after the PIN. */
    private class FakeKeystore : ColotaKeys.Keystore {
        val keys = mutableMapOf<String, SecretKey>()
        var unlocked = true

        override fun key(alias: String): SecretKey? {
            if (alias == ColotaKeys.ACCOUNT_ALIAS && !unlocked) throw UserNotAuthenticatedException()
            return keys[alias]
        }

        override fun create(alias: String, needsUnlock: Boolean): SecretKey {
            if (needsUnlock && !unlocked) throw UserNotAuthenticatedException()
            return KeyGenerator.getInstance("AES").apply { init(256) }.generateKey().also { keys[alias] = it }
        }

        override fun delete(alias: String) {
            keys.remove(alias)
        }
    }

    private val stored = mutableMapOf<String, String>()
    private val storage = mockk<SecureStorageHelper> {
        every { getString(any(), any()) } answers { stored[firstArg()] ?: secondArg() }
        every { commitStrings(any()) } answers { stored.putAll(firstArg<Map<String, String>>()) }
    }
    private val keystore = FakeKeystore()
    private val prefs = ApplicationProvider.getApplicationContext<Context>()
        .getSharedPreferences("colota_pairing_test", Context.MODE_PRIVATE)
    private val keys = ColotaKeys(prefs, keystore)
    private val sync = mockk<ColotaSync>(relaxed = true)
    private val api = mockk<ColotaApi>()
    private val clients = mutableListOf<Pair<String, String?>>()
    private val pairing = ColotaPairing(storage, keys, sync) { url, token -> clients += url to token; api }

    @Test
    fun `a taken code keeps the server and token for the routes after it, a refused one nothing`() = runBlocking {
        coEvery { api.pair("wrong", "Pixel") } returns Answer.Refused(400)
        assertEquals(Answer.Refused(400), pairing.pair("https://colota.example", "wrong", "Pixel"))
        assertEquals(emptyMap<String, String>(), stored)

        coEvery { api.pair("code", "Pixel") } returns Answer.Ok(Paired("id", "token"))
        assertEquals(Answer.Ok(Unit), pairing.pair("https://colota.example", "code", "Pixel"))
        val paired = mapOf(KEY_COLOTA_SERVER_URL to "https://colota.example", KEY_COLOTA_DEVICE_TOKEN to "token")
        assertEquals(paired, stored)
        assertEquals(listOf("https://colota.example" to null, "https://colota.example" to null), clients)
    }

    @Test
    fun `a paired phone can't pair again, which would drop the token its card belongs to`() = runBlocking {
        stored[KEY_COLOTA_DEVICE_TOKEN] = "token"
        assertThrows(IllegalStateException::class.java) {
            runBlocking { pairing.pair("https://colota.example", "code", "Pixel") }
        }
        assertEquals("token", stored[KEY_COLOTA_DEVICE_TOKEN])
    }

    @Test
    fun `a link to plain http outside a private network is refused before the code is sent`() {
        for (url in listOf("http://8.8.8.8", "ftp://colota.example", "colota.example")) {
            assertThrows(url, IllegalArgumentException::class.java) {
                runBlocking { pairing.pair(url, "code", "Pixel") }
            }
        }
        assertEquals(emptyList<Pair<String, String?>>(), clients)
        assertEquals(emptyMap<String, String>(), stored)
    }

    @Test
    fun `an account with keys is told apart from one without, so the phone doesn't make words for a taken account`() =
        runBlocking {
            stored[KEY_COLOTA_SERVER_URL] = "https://colota.example"
            stored[KEY_COLOTA_DEVICE_TOKEN] = "token"
            val own = AccountInfo("account", 1, emptyList(), null, null, false)
            coEvery { api.account() } returnsMany
                listOf(Answer.Refused(403), Answer.Refused(404), Answer.Retry(0), Answer.Ok(own))

            assertEquals(Answer.Ok(true), pairing.accountHasKeys())
            assertEquals(Answer.Ok(false), pairing.accountHasKeys())
            assertEquals(Answer.Retry(0), pairing.accountHasKeys())
            assertEquals(Answer.Ok(true), pairing.accountHasKeys())
            assertEquals("https://colota.example" to "token", clients.last())
        }

    @Test
    fun `a new account's card is signed by the root key of its words and carries this phone's keys`() {
        stored[KEY_COLOTA_DEVICE_TOKEN] = "token"
        every { sync.started() } returns false
        val card = slot<Card>()
        val cardBytes = slot<ByteArray>()
        every { sync.start(capture(card), capture(cardBytes)) } returns Unit

        val words = pairing.createAccount()

        val entropy = RecoveryWords.decode(words.joinToString(" "))!!
        assertArrayEquals(entropy, keys.words())
        val root = RecoveryWords.rootSeed(entropy)
        val rootPublic = Ed25519PrivateKeyParameters(root, 0).generatePublicKey().encoded
        assertNotNull(Signed.verify(rootPublic, "colota/phone/v1", cardBytes.captured, 1))
        assertArrayEquals(card.captured.toJson(), Signed.unframe(Signed.unframe(cardBytes.captured, 2)!![0], 1)!![0])
        assertEquals(1, card.captured.generation)
        assertEquals(base64(rootPublic), card.captured.root)
        assertEquals(base64(ColotaObjects.readerPublic(RecoveryWords.recoverySeed(entropy))), card.captured.recovery)
        val phone = keys.phone()!!
        assertEquals(phone.kemPublic() to phone.signPublic(), card.captured.kem to card.captured.sign)
    }

    @Test
    fun `without a fresh unlock nothing is saved, so the next try starts clean`() {
        stored[KEY_COLOTA_DEVICE_TOKEN] = "token"
        every { sync.started() } returns false
        keystore.unlocked = false

        assertThrows(UserNotAuthenticatedException::class.java) { pairing.createAccount() }

        assertNull(keys.phone())
        verify(exactly = 0) { sync.start(any(), any()) }
    }

    @Test
    fun `a phone with an account keeps its words, since they are the only way back into it`() {
        stored[KEY_COLOTA_DEVICE_TOKEN] = "token"
        every { sync.started() } returns false
        every { sync.start(any(), any()) } returns Unit
        val words = pairing.createAccount()
        every { sync.started() } returns true

        assertThrows(IllegalStateException::class.java) { pairing.createAccount() }

        assertArrayEquals(RecoveryWords.decode(words.joinToString(" ")), keys.words())
    }

    @Test
    fun `the words shown again are the ones the account was made from, and only right after an unlock`() {
        stored[KEY_COLOTA_DEVICE_TOKEN] = "token"
        every { sync.started() } returns false
        every { sync.start(any(), any()) } returns Unit
        val words = pairing.createAccount()

        assertEquals(words, pairing.words())

        keystore.unlocked = false
        assertThrows(UserNotAuthenticatedException::class.java) { pairing.words() }
    }

    @Test
    fun `a takeover that stopped before the switch isn't an account yet, so the screen offers the words again`() {
        val pending = mockk<Card>() to ByteArray(0)
        every { sync.started() } returns true
        every { sync.pendingSwitch() } returns pending
        assertFalse(pairing.hasAccount())

        every { sync.pendingSwitch() } returns null
        assertTrue(pairing.hasAccount())
    }

    @Test
    fun `an unpaired phone gets no account, which would keep points from bulk deletes with no server behind it`() {
        every { sync.started() } returns false

        assertThrows(IllegalStateException::class.java) { pairing.createAccount() }

        assertNull(keys.phone())
    }

    private fun base64(bytes: ByteArray) = Base64.getEncoder().encodeToString(bytes)
}
