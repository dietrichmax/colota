package com.Colota.bridge

import android.content.Context
import android.os.Build
import androidx.test.core.app.ApplicationProvider
import com.Colota.sync.colota.Answer
import com.Colota.sync.colota.ColotaPairing
import com.Colota.util.SecureStorageHelper
import com.Colota.util.SecureStorageHelper.Companion.KEY_COLOTA_DEVICE_TOKEN
import com.Colota.util.SecureStorageHelper.Companion.KEY_COLOTA_SERVER_URL
import com.facebook.react.bridge.BridgeReactContext
import com.facebook.react.bridge.Promise
import io.mockk.coEvery
import io.mockk.every
import io.mockk.mockk
import io.mockk.verify
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

@RunWith(RobolectricTestRunner::class)
class ColotaServerModuleTest {

    private val stored = mutableMapOf<String, String>()
    private val storage = mockk<SecureStorageHelper> {
        every { getString(any(), any()) } answers { stored[firstArg()] ?: secondArg() }
    }
    private val pairing = mockk<ColotaPairing>()
    private val name = ColotaServerModule.deviceName(Build.MODEL)
    private val module = ColotaServerModule(
        BridgeReactContext(ApplicationProvider.getApplicationContext<Context>()),
        storage,
        { pairing },
        CoroutineScope(Dispatchers.Unconfined)
    )

    @Test
    fun `the server counts as paired only with a device token, so a half-saved pairing offers pairing again`() {
        stored[KEY_COLOTA_SERVER_URL] = "https://colota.example"
        val unpaired = mockk<Promise>(relaxed = true)
        module.getServer(unpaired)
        verify { unpaired.resolve(null) }

        stored[KEY_COLOTA_DEVICE_TOKEN] = "token"
        val paired = mockk<Promise>(relaxed = true)
        module.getServer(paired)
        verify { paired.resolve("https://colota.example") }
    }

    @Test
    fun `each pairing outcome reaches the screen as its own code, so it can say what to do next`() {
        val outcomes = listOf(
            Answer.Refused(404) to ("E_REFUSED" to "404"),
            Answer.RateLimited(60) to ("E_RATE_LIMITED" to "Too many attempts"),
            Answer.Retry(0) to ("E_RETRY" to "0")
        )
        for ((answer, rejected) in outcomes) {
            coEvery { pairing.pair("https://colota.example", "code", name) } returns answer
            val promise = mockk<Promise>(relaxed = true)
            module.pair("https://colota.example", "code", promise)
            verify { promise.reject(rejected.first, rejected.second) }
        }

        coEvery { pairing.pair("http://8.8.8.8", "code", name) } throws IllegalArgumentException("unsafe")
        val unsafe = mockk<Promise>(relaxed = true)
        module.pair("http://8.8.8.8", "code", unsafe)
        verify { unsafe.reject("E_PAIR", "unsafe", any<Throwable>()) }

        coEvery { pairing.pair("https://colota.example", "code", name) } returns Answer.Ok(Unit)
        val ok = mockk<Promise>(relaxed = true)
        module.pair("https://colota.example", "code", ok)
        verify { ok.resolve(null) }
    }

    @Test
    fun `a model the server would refuse as a name still pairs`() {
        assertEquals("Pixel7", ColotaServerModule.deviceName(" Pixel\u00007 "))
        assertEquals("Android", ColotaServerModule.deviceName(""))
        assertEquals("Android", ColotaServerModule.deviceName(null))
        assertEquals(100, ColotaServerModule.deviceName("x".repeat(150)).length)
    }
}
