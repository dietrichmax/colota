package com.Colota.sync.colota

import android.security.keystore.UserNotAuthenticatedException
import com.Colota.util.SecureStorageHelper
import com.Colota.util.SecureStorageHelper.Companion.KEY_COLOTA_DEVICE_TOKEN
import com.Colota.util.SecureStorageHelper.Companion.KEY_COLOTA_SERVER_URL
import io.mockk.coEvery
import io.mockk.coVerify
import io.mockk.every
import io.mockk.mockk
import kotlinx.coroutines.runBlocking
import org.bouncycastle.crypto.hpke.HPKE
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Test
import java.util.Base64

/** The browser's QR code unlocks the history only with the account's seed, sealed for the browser's own key. */
class PhoneUnlockTest {

    private val vector = serverFixture.getJSONObject("unlock")
    private val id = vector.getString("id")
    private val browserSeed = b64(vector.getJSONObject("browser").getString("seed"))
    private val browserKey = b64(vector.getJSONObject("browser").getString("public"))
    private val key = vector.getString("code").substringAfter("key=")
    private val recoverySeed = b64(serverFixture.getJSONObject("keys").getJSONObject("recovery").getString("seed"))
    private val card = cardOf(serverFixture.getJSONArray("cards").getJSONObject(0).getJSONObject("header"))
    private val entropy = RecoveryWords.decode(serverFixture.getJSONObject("keys").getString("words"))!!
    private val storage = mockk<SecureStorageHelper> {
        every { getString(KEY_COLOTA_SERVER_URL, any()) } returns "https://colota.example"
        every { getString(KEY_COLOTA_DEVICE_TOKEN, any()) } returns "token"
    }
    // A fresh copy each time, as the keystore decrypts one, since the unlock overwrites it.
    private val keys = mockk<ColotaKeys> { every { words() } answers { entropy.copyOf() } }
    private val sync = mockk<ColotaSync> { every { registeredCard() } returns card }
    private val api = mockk<ColotaApi> {
        coEvery { unlockRequest(id) } returns Answer.Ok(UnlockRequest(browserKey, "Firefox on Linux"))
    }
    private val unlock = PhoneUnlock(storage, keys, sync, { _, _ -> api })

    @Test
    fun `the browser's key gets the account's recovery seed, bound to its request`() = runBlocking<Unit> {
        var sealed = ByteArray(0)
        coEvery { api.answerUnlock(id, any()) } answers {
            sealed = secondArg()
            Answer.Ok(Unit)
        }

        assertEquals(Answer.Ok(Unit), unlock.answer(id, key))

        assertArrayEquals(recoverySeed, open(sealed, id))
        assertThrows("Moved to another request, it opens nothing", Exception::class.java) {
            open(sealed, "0f5c3d2e-8a71-4b6c-9e10-2d4f6a8b0c1e")
        }
    }

    @Test
    fun `the browser's name shows before the owner confirms, and a code that is gone reaches the screen`() = runBlocking {
        assertEquals(Answer.Ok("Firefox on Linux"), unlock.browser(id, key))

        coEvery { api.unlockRequest(id) } returns Answer.Refused(404)
        assertEquals(Answer.Refused(404), unlock.browser(id, key))
        assertEquals(Answer.Refused(404), unlock.answer(id, key))
        coVerify(exactly = 0) { api.answerUnlock(any(), any()) }
    }

    @Test
    fun `a key the code doesn't name gets nothing, so a server that swaps it can't read the history`() {
        val swapped = ColotaObjects.readerPublic(ByteArray(32) { 7 })
        coEvery { api.unlockRequest(id) } returns Answer.Ok(UnlockRequest(swapped, "Firefox on Linux"))

        assertThrows(IllegalStateException::class.java) { runBlocking { unlock.browser(id, key) } }
        assertThrows(IllegalStateException::class.java) { runBlocking { unlock.answer(id, key) } }
        coVerify(exactly = 0) { api.answerUnlock(any(), any()) }
    }

    @Test
    fun `words that are not the account's send nothing, since the browser would drop their seed`() {
        val other = TestAccount().entropy
        every { keys.words() } answers { other.copyOf() }

        assertThrows(IllegalStateException::class.java) { runBlocking { unlock.answer(id, key) } }
        coVerify(exactly = 0) { api.unlockRequest(any()) }
        coVerify(exactly = 0) { api.answerUnlock(any(), any()) }
    }

    @Test
    fun `outside the unlock window nothing is sent, so the seed never leaves without the owner's confirmation`() {
        every { keys.words() } throws UserNotAuthenticatedException()

        assertThrows(UserNotAuthenticatedException::class.java) { runBlocking { unlock.answer(id, key) } }
        coVerify(exactly = 0) { api.unlockRequest(any()) }
    }

    @Test
    fun `a phone without words or before the server took its card sends nothing`() = runBlocking {
        every { keys.words() } returns null
        assertNull(unlock.answer(id, key))

        every { keys.words() } answers { entropy.copyOf() }
        every { sync.registeredCard() } returns null
        assertEquals(Answer.Retry(0), unlock.answer(id, key))
        coVerify(exactly = 0) { api.unlockRequest(any()) }
    }

    private fun open(sealed: ByteArray, request: String): ByteArray {
        val (encapsulated, ciphertext) = Signed.unframe(sealed, 2)!!
        val hpke = HPKE(HPKE.mode_base, HPKE.kem_X_WING, HPKE.kdf_HKDF_SHA256, HPKE.aead_AES_GCM256)
        val info = "colota/phone-unlock/v1".toByteArray() + request.toByteArray()
        val context = hpke.setupBaseR(encapsulated, hpke.deserializePrivateKey(browserSeed, browserKey), info)
        return context.open(ByteArray(0), ciphertext)
    }

    private fun b64(text: String) = Base64.getDecoder().decode(text)
}
