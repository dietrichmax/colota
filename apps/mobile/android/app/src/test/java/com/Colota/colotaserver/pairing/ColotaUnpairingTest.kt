package com.Colota.colotaserver.pairing

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import com.Colota.colotaserver.Answer
import com.Colota.colotaserver.ColotaApi
import com.Colota.colotaserver.DEVICE_ID
import com.Colota.colotaserver.DeviceInfo
import com.Colota.colotaserver.keys.ColotaKeys
import com.Colota.colotaserver.keys.SeedKeys
import com.Colota.colotaserver.pairing.ColotaUnpairing.Pairing
import com.Colota.colotaserver.pairing.ColotaUnpairing.State
import com.Colota.colotaserver.sync.ColotaSync
import com.Colota.colotaserver.takeover.ColotaRestore
import com.Colota.util.SecureStorageHelper
import com.Colota.util.SecureStorageHelper.Companion.KEY_COLOTA_DEVICE_TOKEN
import com.Colota.util.SecureStorageHelper.Companion.KEY_COLOTA_LIVE_LINKS
import com.Colota.util.SecureStorageHelper.Companion.KEY_COLOTA_MAP_LAYER
import com.Colota.util.SecureStorageHelper.Companion.KEY_COLOTA_MAP_LAYERS
import com.Colota.util.SecureStorageHelper.Companion.KEY_COLOTA_SERVER_URL
import io.mockk.coEvery
import io.mockk.coVerify
import io.mockk.coVerifyOrder
import io.mockk.every
import io.mockk.mockk
import io.mockk.verify
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.delay
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import kotlin.concurrent.thread
import java.util.concurrent.CountDownLatch
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey

@RunWith(RobolectricTestRunner::class)
class ColotaUnpairingTest {

    private class FakeKeystore : ColotaKeys.Keystore {
        val keys = mutableMapOf<String, SecretKey>()
        var failDelete = false

        override fun key(alias: String): SecretKey? = keys[alias]

        override fun create(alias: String, needsUnlock: Boolean): SecretKey =
            KeyGenerator.getInstance("AES").apply { init(256) }.generateKey().also { keys[alias] = it }

        override fun delete(alias: String) {
            if (failDelete) throw java.security.KeyStoreException("Keystore unavailable")
            keys.remove(alias)
        }
    }

    private val paired = mapOf(
        KEY_COLOTA_SERVER_URL to "https://colota.example", KEY_COLOTA_DEVICE_TOKEN to "token",
        // A live link's key would read nothing on another server, and the server ends the phone's links with it.
        KEY_COLOTA_LIVE_LINKS to "[]",
        // A layer's address can hold an API key of the server.
        KEY_COLOTA_MAP_LAYERS to "[]", KEY_COLOTA_MAP_LAYER to "a"
    )
    private val stored = paired.toMutableMap()
    private val storage = mockk<SecureStorageHelper> {
        every { getString(any(), any()) } answers { stored[firstArg()] ?: secondArg() }
        every { commitRemove(any()) } answers { firstArg<Collection<String>>().forEach(stored::remove) }
    }
    private val keystore = FakeKeystore()
    private val seed = ByteArray(32) { 3 }
    private val keys = ColotaKeys(
        ApplicationProvider.getApplicationContext<Context>().getSharedPreferences("colota_unpairing_test", Context.MODE_PRIVATE),
        keystore
    ).apply {
        saveSeed(seed)
    }
    private val sync = mockk<ColotaSync>(relaxed = true)
    private val api = mockk<ColotaApi>()
    private val clients = mutableListOf<Pair<String, String?>>()
    private val unpairing = ColotaUnpairing(storage, keys, sync) { url, token -> clients += url to token; api }

    @Test
    fun `only a 401 reads as removed, so no network, a rate limit or another refusal never offers to unpair`() =
        runBlocking {
            val outcomes = listOf(
                Answer.Ok(DeviceInfo(DEVICE_ID, "anna@example.com", null, 1)) to
                    Answer.Ok(Pairing(State.PAIRED, "anna@example.com")),
                Answer.Refused(401) to Answer.Ok(Pairing(State.REMOVED, null)),
                Answer.Refused(403) to Answer.Refused(403),
                Answer.RateLimited(60) to Answer.RateLimited(60),
                Answer.Retry(0) to Answer.Retry(0)
            )
            for ((answer, state) in outcomes) {
                coEvery { api.device() } returns answer
                assertEquals(state, unpairing.state())
            }
            assertTrue(clients.all { it == "https://colota.example" to "token" })
        }

    @Test
    fun `an app below the server's minimum reads as outdated, and one at it doesn't`() = runBlocking {
        coEvery { api.device() } returns Answer.Ok(DeviceInfo(DEVICE_ID, "anna@example.com", null, 60))

        assertEquals(Answer.Ok(Pairing(State.OUTDATED, "anna@example.com")), unpairing.state(59))
        assertEquals(Answer.Ok(Pairing(State.PAIRED, "anna@example.com")), unpairing.state(60))
    }

    @Test
    fun `unpairing removes the phone on the server, then its sync state, keys and words and last the token`() =
        runBlocking {
            coEvery { api.unpair() } returns Answer.Ok(Unit)

            assertTrue(unpairing.unpair())

            coVerifyOrder {
                api.unpair()
                sync.forget()
                storage.commitRemove(match { it.containsAll(listOf(KEY_COLOTA_DEVICE_TOKEN, KEY_COLOTA_SERVER_URL)) })
            }
            assertEquals(listOf("https://colota.example" to "token"), clients)
            assertEquals(emptyMap<String, String>(), stored)
            assertNull(keys.seed())
            assertNull(keys.blockKey(SeedKeys.keyCheck(seed)))
            assertTrue(keystore.keys.isEmpty())
        }

    @Test
    fun `a phone the server removed already unpairs as confirmed`() = runBlocking {
        coEvery { api.unpair() } returns Answer.Refused(401)
        assertTrue(unpairing.unpair())
        assertEquals(emptyMap<String, String>(), stored)
    }

    @Test
    fun `a server that doesn't answer can't keep the phone paired, but the screen learns it wasn't confirmed`() =
        runBlocking {
            for (answer in listOf(Answer.Retry(0), Answer.RateLimited(60), Answer.Refused(500))) {
                stored.putAll(paired)
                coEvery { api.unpair() } returns answer
                assertFalse(unpairing.unpair())
                assertEquals(emptyMap<String, String>(), stored)
            }
            assertNull(keys.seed())
        }

    @Test
    fun `a phone stopped halfway keeps its token, so it still shows as paired and can unpair again`() {
        coEvery { api.unpair() } returns Answer.Ok(Unit)
        every { sync.forget() } throws IllegalStateException("A restore is replacing the database")

        assertThrows(IllegalStateException::class.java) { runBlocking { unpairing.unpair() } }

        assertEquals(paired, stored)
    }

    @Test
    fun `a Keystore that fails to delete keeps the token, so the phone still offers to unpair instead of looking clean`() {
        coEvery { api.unpair() } returns Answer.Ok(Unit)
        keystore.failDelete = true

        assertThrows(java.security.KeyStoreException::class.java) { runBlocking { unpairing.unpair() } }

        assertEquals(paired, stored)
    }

    @Test
    fun `unpairing waits for a takeover under way, so the takeover can't leave its keys behind the wipe`() = runBlocking {
        coEvery { api.unpair() } returns Answer.Ok(Unit)
        ColotaRestore.RESTORING.lock()
        val unpaired = try {
            async(Dispatchers.Default) { unpairing.unpair() }.also {
                delay(200)
                coVerify(exactly = 0) { api.unpair() }
            }
        } finally {
            ColotaRestore.RESTORING.unlock()
        }
        assertTrue(unpaired.await())
    }

    @Test
    fun `unpairing waits for an account being created, so its words can't outlive the wipe`() = runBlocking {
        coEvery { api.unpair() } returns Answer.Ok(Unit)
        val held = CountDownLatch(1)
        val release = CountDownLatch(1)
        thread { synchronized(ColotaPairing.CREATING) { held.countDown(); release.await() } }
        held.await()
        val unpaired = async(Dispatchers.Default) { unpairing.unpair() }
        delay(200)
        verify(exactly = 0) { sync.forget() }
        release.countDown()
        assertTrue(unpaired.await())
        verify { sync.forget() }
    }

    @Test
    fun `a phone without a token sends nothing and still drops what is left`() = runBlocking {
        stored.clear()
        assertTrue(unpairing.unpair())
        coVerify(exactly = 0) { api.unpair() }
        assertNull(keys.blockKey(SeedKeys.keyCheck(seed)))
    }
}
