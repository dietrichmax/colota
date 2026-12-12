package com.Colota.colotaserver.browser

import android.security.keystore.UserNotAuthenticatedException
import com.Colota.colotaserver.Answer
import com.Colota.colotaserver.ColotaApi
import com.Colota.colotaserver.TestAccount
import com.Colota.colotaserver.format.Signed
import com.Colota.colotaserver.keys.ColotaKeys
import com.Colota.colotaserver.keys.SeedKeys
import com.Colota.colotaserver.serverFixture
import com.Colota.colotaserver.sync.ColotaState
import com.Colota.colotaserver.sync.ColotaSync
import com.Colota.colotaserver.sync.SyncAccount
import com.Colota.util.SecureStorageHelper
import com.Colota.util.SecureStorageHelper.Companion.KEY_COLOTA_DEVICE_TOKEN
import com.Colota.util.SecureStorageHelper.Companion.KEY_COLOTA_SERVER_URL
import io.mockk.coEvery
import io.mockk.coVerify
import io.mockk.every
import io.mockk.mockk
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Test
import java.util.Base64
import javax.crypto.Cipher
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec

/** The browser's QR code unlocks the history only with the account's seed, sealed under the code's own key. */
class PhoneUnlockTest {

    private val vector = serverFixture.getJSONObject("unlock")
    private val id = vector.getString("id")
    private val key = vector.getString("code").substringAfter("key=")
    private val seed = b64(serverFixture.getJSONObject("seed").getString("seed"))
    private val account = SyncAccount(
        serverFixture.getString("account"), serverFixture.getString("device"), SeedKeys.keyCheck(seed), true,
        ColotaState.MADE_HERE
    )
    private val storage = mockk<SecureStorageHelper> {
        every { getString(KEY_COLOTA_SERVER_URL, any()) } returns "https://colota.example"
        every { getString(KEY_COLOTA_DEVICE_TOKEN, any()) } returns "token"
    }
    // A fresh copy each time, as the keystore decrypts one, since the unlock overwrites it.
    private val keys = mockk<ColotaKeys> { every { seed() } answers { seed.copyOf() } }
    private val sync = mockk<ColotaSync> { every { account() } returns account }
    private val api = mockk<ColotaApi> {
        coEvery { unlockRequest(id) } returns Answer.Ok("Firefox on Linux")
    }
    private val unlock = PhoneUnlock(storage, keys, sync, { _, _ -> api })

    @Test
    fun `the code's key gets the account's seed, bound to its request`() = runBlocking<Unit> {
        var sealed = ByteArray(0)
        coEvery { api.answerUnlock(id, any()) } answers {
            sealed = secondArg()
            Answer.Ok(Unit)
        }

        assertEquals(Answer.Ok(Unit), unlock.answer(id, key))

        assertArrayEquals(seed, open(sealed, id))
        assertThrows("Moved to another request, it opens nothing", Exception::class.java) {
            open(sealed, "0f5c3d2e-8a71-4b6c-9e10-2d4f6a8b0c1e")
        }
    }

    @Test
    fun `the browser's name shows before the owner confirms, and a code that is gone reaches the screen`() = runBlocking {
        assertEquals(Answer.Ok("Firefox on Linux"), unlock.browser(id))

        coEvery { api.unlockRequest(id) } returns Answer.Refused(404)
        coEvery { api.answerUnlock(id, any()) } returns Answer.Refused(404)
        assertEquals(Answer.Refused(404), unlock.browser(id))
        assertEquals(Answer.Refused(404), unlock.answer(id, key))
    }

    @Test
    fun `a key that isn't 32 bytes in base64url sends nothing, so a mangled code never seals the seed`() {
        for (bad in listOf(key.dropLast(1), "$key=", key.replace('-', '+'))) {
            assertThrows(IllegalArgumentException::class.java) { runBlocking { unlock.answer(id, bad) } }
        }
        coVerify(exactly = 0) { api.answerUnlock(any(), any()) }
    }

    @Test
    fun `a seed that is not the account's sends nothing, since the browser would drop it`() {
        val other = TestAccount(ByteArray(32) { 7 }).seed
        every { keys.seed() } answers { other.copyOf() }

        assertThrows(IllegalStateException::class.java) { runBlocking { unlock.answer(id, key) } }
        coVerify(exactly = 0) { api.answerUnlock(any(), any()) }
    }

    @Test
    fun `outside the unlock window nothing is sent, so the seed never leaves without the owner's confirmation`() {
        every { keys.seed() } throws UserNotAuthenticatedException()

        assertThrows(UserNotAuthenticatedException::class.java) { runBlocking { unlock.answer(id, key) } }
        coVerify(exactly = 0) { api.answerUnlock(any(), any()) }
    }

    @Test
    fun `a phone without a seed or before the server took it sends nothing`() = runBlocking {
        every { keys.seed() } returns null
        assertNull(unlock.answer(id, key))

        every { keys.seed() } answers { seed.copyOf() }
        every { sync.account() } returns SyncAccount(account.account, account.device, account.keyCheck, false, 0)
        assertEquals(Answer.Retry(0), unlock.answer(id, key))
        coVerify(exactly = 0) { api.answerUnlock(any(), any()) }
    }

    private fun open(sealed: ByteArray, request: String): ByteArray = Cipher.getInstance("AES/GCM/NoPadding").run {
        val oneTimeKey = SecretKeySpec(Base64.getUrlDecoder().decode(key), "AES")
        init(Cipher.DECRYPT_MODE, oneTimeKey, GCMParameterSpec(128, sealed, 0, 12))
        updateAAD(Signed.frame(listOf("colota/phone-unlock/v2".toByteArray(), request.toByteArray())))
        doFinal(sealed, 12, sealed.size - 12)
    }

    private fun b64(text: String) = Base64.getDecoder().decode(text)
}
