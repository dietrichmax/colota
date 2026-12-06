package com.Colota.sync.colota

import android.security.keystore.UserNotAuthenticatedException
import com.Colota.util.SecureStorageHelper
import com.Colota.util.SecureStorageHelper.Companion.KEY_COLOTA_DEVICE_TOKEN
import com.Colota.util.SecureStorageHelper.Companion.KEY_COLOTA_SERVER_URL
import io.mockk.coEvery
import io.mockk.coVerify
import io.mockk.every
import io.mockk.mockk
import io.mockk.slot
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

class BrowserReadingTest {

    private val password = serverFixture.getJSONObject("password")
    private val card = cardOf(serverFixture.getJSONArray("cards").getJSONObject(0).getJSONObject("header"))
    private val entropy = RecoveryWords.decode(serverFixture.getJSONObject("keys").getString("words"))!!
    private val storage = mockk<SecureStorageHelper> {
        every { getString(KEY_COLOTA_SERVER_URL, any()) } returns "https://colota.example"
        every { getString(KEY_COLOTA_DEVICE_TOKEN, any()) } returns "token"
    }
    // A fresh copy each time, as the keystore decrypts one, since the reading overwrites it.
    private val keys = mockk<ColotaKeys> { every { words() } answers { entropy.copyOf() } }
    private val sync = mockk<ColotaSync>(relaxed = true) { every { registeredCard() } returns card }
    private val api = mockk<ColotaApi> {
        coEvery { device() } returns Answer.Ok(DeviceInfo("id", "Pixel", password.getString("email"), card.account))
    }
    private val reading = BrowserReading(storage, keys, sync, { _, _ -> api })

    @Test
    fun `the browser opens what is stored with the vectors' password, a decomposed umlaut and a capital email included`() =
        runBlocking {
            assertArrayEquals(
                "The opener below opens the browser's own vector",
                b64(serverFixture.getJSONObject("keys").getJSONObject("recovery").getString("seed")),
                open(b64(password.getString("wrappedKey")))
            )
            val login = slot<ByteArray>()
            var sentLogin = ByteArray(0)
            var wrapped = ByteArray(0)
            coEvery { api.storeWrappedKey(capture(login), any()) } answers {
                sentLogin = firstArg<ByteArray>().copyOf()
                wrapped = secondArg()
                Answer.Ok(Unit)
            }

            assertEquals(Answer.Ok(Unit), reading.turnOn(password.getString("password")))

            assertArrayEquals(b64(password.getString("loginKey")), sentLogin)
            assertArrayEquals(RecoveryWords.recoverySeed(entropy), open(wrapped))
            assertArrayEquals("The key is overwritten once sent", ByteArray(32), login.captured)
        }

    @Test
    fun `words that are not the account's send nothing, so the browser never gets a seed that opens no copy`() {
        val other = TestAccount().entropy
        every { keys.words() } answers { other.copyOf() }

        assertThrows(IllegalStateException::class.java) { runBlocking { reading.turnOn("password") } }
        coVerify(exactly = 0) { api.device() }
        coVerify(exactly = 0) { api.storeWrappedKey(any(), any()) }
    }

    @Test
    fun `outside the unlock window nothing is sent, so the password never leaves without the owner's confirmation`() {
        every { keys.words() } throws UserNotAuthenticatedException()

        assertThrows(UserNotAuthenticatedException::class.java) { runBlocking { reading.turnOn("password") } }
        coVerify(exactly = 0) { api.device() }
    }

    @Test
    fun `a phone without words or before the server took its card sends nothing, so a 403 means a wrong password`() =
        runBlocking {
            every { keys.words() } returns null
            assertNull(reading.turnOn("password"))

            every { keys.words() } answers { entropy.copyOf() }
            every { sync.registeredCard() } returns null
            assertEquals(Answer.Retry(0), reading.turnOn("password"))
            coVerify(exactly = 0) { api.device() }
        }

    @Test
    fun `the server says whether it holds the wrapped key, so a password reset in the browser asks the phone again`() =
        runBlocking {
            coEvery { api.account() } returns
                Answer.Ok(AccountInfo(card.account, 1, emptyList(), null, null, wrappedKey = false))
            assertEquals(Answer.Ok(false), reading.stored())

            coEvery { api.account() } returns Answer.Ok(AccountInfo(card.account, 1, emptyList(), null, null, true))
            assertEquals(Answer.Ok(true), reading.stored())

            coEvery { api.account() } returns Answer.RateLimited(60)
            assertEquals(Answer.RateLimited(60), reading.stored())

            every { sync.registeredCard() } returns null
            assertNull("Before the server took the card it holds no key to ask about", reading.stored())
            coVerify(exactly = 3) { api.account() }
        }

    private fun open(wrapped: ByteArray): ByteArray = Cipher.getInstance("AES/GCM/NoPadding").run {
        init(
            Cipher.DECRYPT_MODE, SecretKeySpec(b64(password.getString("unlockKey")), "AES"),
            GCMParameterSpec(128, wrapped, 0, 12)
        )
        updateAAD(Signed.frame(listOf("colota/wrapped-key/v1".toByteArray(), b64(card.account))))
        doFinal(wrapped, 12, wrapped.size - 12)
    }

    private fun b64(text: String) = Base64.getDecoder().decode(text)
}
