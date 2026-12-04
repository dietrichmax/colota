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
import io.mockk.verify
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
    private val keys = mockk<ColotaKeys> { every { words() } returns entropy }
    private val sync = mockk<ColotaSync>(relaxed = true) { every { registeredCard() } returns card }
    private val api = mockk<ColotaApi> {
        coEvery { device() } returns Answer.Ok(DeviceInfo("id", "Pixel", password.getString("email"), card.account))
    }
    private val reading = BrowserReading(storage, keys, sync, { _, _ -> api }) { 1_800_000_000L }

    @Test
    fun `the browser opens what is stored with the vectors' password, a decomposed umlaut and a capital email included`() =
        runBlocking {
            val login = slot<ByteArray>()
            val wrapped = slot<ByteArray>()
            coEvery { api.storeWrappedKey(capture(login), capture(wrapped)) } returns Answer.Ok(Unit)

            assertEquals(Answer.Ok(1_800_000_000L), reading.turnOn(password.getString("password")))

            assertArrayEquals(b64(password.getString("loginKey")), login.captured)
            val opened = Cipher.getInstance("AES/GCM/NoPadding").run {
                init(Cipher.DECRYPT_MODE, SecretKeySpec(b64(password.getString("unlockKey")), "AES"),
                    GCMParameterSpec(128, wrapped.captured, 0, 12))
                updateAAD(Signed.frame(listOf("colota/wrapped-key/v1".toByteArray(), b64(card.account))))
                doFinal(wrapped.captured, 12, wrapped.captured.size - 12)
            }
            assertArrayEquals(RecoveryWords.recoverySeed(entropy), opened)
            verify { sync.markWrapped(card.account, 1_800_000_000L) }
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

            every { keys.words() } returns entropy
            every { sync.registeredCard() } returns null
            assertEquals(Answer.Retry(0), reading.turnOn("password"))
            coVerify(exactly = 0) { api.device() }
        }

    @Test
    fun `a refused password is not remembered as on`() = runBlocking {
        coEvery { api.storeWrappedKey(any(), any()) } returns Answer.Refused(403)

        assertEquals(Answer.Refused(403), reading.turnOn("wrong password"))
        verify(exactly = 0) { sync.markWrapped(any(), any()) }
    }

    private fun b64(text: String) = Base64.getDecoder().decode(text)
}
