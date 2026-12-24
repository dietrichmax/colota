package com.Colota.colotaserver.browser

import android.security.keystore.UserNotAuthenticatedException
import com.Colota.colotaserver.Answer
import com.Colota.colotaserver.ColotaApi
import com.Colota.colotaserver.DEVICE_ID
import com.Colota.colotaserver.DeviceInfo
import com.Colota.colotaserver.TestAccount
import com.Colota.colotaserver.format.Signed
import com.Colota.colotaserver.keys.ColotaKeys
import com.Colota.colotaserver.keys.PasswordKeys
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
    private val accountId = serverFixture.getString("account")
    private val seed = b64(serverFixture.getJSONObject("seed").getString("seed"))
    private val keyCheck = SeedKeys.keyCheck(seed)
    private val account =
        SyncAccount(accountId, serverFixture.getString("device"), keyCheck, true, ColotaState.MADE_HERE)
    private val storage = mockk<SecureStorageHelper> {
        every { getString(KEY_COLOTA_SERVER_URL, any()) } returns "https://colota.example"
        every { getString(KEY_COLOTA_DEVICE_TOKEN, any()) } returns "token"
    }
    // A fresh copy each time, as the keystore decrypts one, since the reading overwrites it.
    private val keys = mockk<ColotaKeys> { every { seed() } answers { seed.copyOf() } }
    private val sync = mockk<ColotaSync>(relaxed = true) { every { account() } returns account }
    private val api = mockk<ColotaApi> {
        coEvery { device() } returns Answer.Ok(DeviceInfo(DEVICE_ID, password.getString("email"), accountId, 1))
    }
    private val reading = BrowserReading(storage, keys, sync, { _, _ -> api })

    @Test
    fun `the browser opens what is stored with the vectors' password, a decomposed umlaut and a capital email included`() =
        runBlocking {
            assertArrayEquals(
                "The opener below opens the browser's own vector",
                seed,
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
            assertArrayEquals(seed, open(wrapped))
            assertArrayEquals(
                "The phone's own unwrap opens it, as a new phone does for a takeover",
                seed,
                PasswordKeys.derive(password.getString("password"), password.getString("email"))
                    .unwrap(wrapped, b64(accountId))
            )
            assertArrayEquals("The key is overwritten once sent", ByteArray(32), login.captured)
        }

    @Test
    fun `a seed that is not the account's sends nothing, so the browser never gets a seed that opens no block`() {
        val other = TestAccount(ByteArray(32) { 7 }).seed
        every { keys.seed() } answers { other.copyOf() }

        assertThrows(IllegalStateException::class.java) { runBlocking { reading.turnOn("password") } }
        coVerify(exactly = 0) { api.device() }
        coVerify(exactly = 0) { api.storeWrappedKey(any(), any()) }
    }

    @Test
    fun `outside the unlock window nothing is sent, so the password never leaves without the owner's confirmation`() {
        every { keys.seed() } throws UserNotAuthenticatedException()

        assertThrows(UserNotAuthenticatedException::class.java) { runBlocking { reading.turnOn("password") } }
        coVerify(exactly = 0) { api.device() }
    }

    @Test
    fun `a phone without a seed or before the server took it sends nothing, so a 403 means a wrong password`() =
        runBlocking {
            every { keys.seed() } returns null
            assertNull(reading.turnOn("password"))

            every { keys.seed() } answers { seed.copyOf() }
            every { sync.account() } returns SyncAccount(accountId, "device", keyCheck, false, ColotaState.MADE_HERE)
            assertEquals(Answer.Retry(0), reading.turnOn("password"))
            coVerify(exactly = 0) { api.device() }
        }

    private fun open(wrapped: ByteArray): ByteArray = Cipher.getInstance("AES/GCM/NoPadding").run {
        init(
            Cipher.DECRYPT_MODE, SecretKeySpec(b64(password.getString("unlockKey")), "AES"),
            GCMParameterSpec(128, wrapped, 0, 12)
        )
        updateAAD(Signed.frame(listOf("colota/wrapped-key/v2".toByteArray(), b64(accountId))))
        doFinal(wrapped, 12, wrapped.size - 12)
    }

    private fun b64(text: String) = Base64.getDecoder().decode(text)
}
