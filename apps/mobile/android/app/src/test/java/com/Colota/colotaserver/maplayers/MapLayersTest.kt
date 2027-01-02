package com.Colota.colotaserver.maplayers

import com.Colota.colotaserver.Answer
import com.Colota.colotaserver.ColotaApi
import com.Colota.util.SecureStorageHelper
import com.Colota.util.SecureStorageHelper.Companion.KEY_COLOTA_DEVICE_TOKEN
import com.Colota.util.SecureStorageHelper.Companion.KEY_COLOTA_SERVER_URL
import io.mockk.coEvery
import io.mockk.every
import io.mockk.mockk
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Test

class MapLayersTest {

    private val stored = mutableMapOf(KEY_COLOTA_SERVER_URL to "https://colota.example", KEY_COLOTA_DEVICE_TOKEN to "token")
    private val storage = mockk<SecureStorageHelper> {
        every { getString(any(), any()) } answers { stored[firstArg()] ?: secondArg() }
        every { commitStrings(any()) } answers { stored.putAll(firstArg()) }
        every { commitRemove(any()) } answers { stored.keys.removeAll(firstArg<Collection<String>>().toSet()) }
    }
    private val api = mockk<ColotaApi>()
    private val layers = MapLayers(storage) { _, _ -> api }
    private val aerial = """[{"id":"a"}]"""

    @Test
    fun `the layers read last stay while the server gives no answer, so the picked map still shows`() = runBlocking {
        assertEquals("Nothing was read yet", StoredLayers(null, null), layers.stored())
        coEvery { api.mapLayers() } returns Answer.Ok(aerial)
        layers.refresh()
        layers.pick("a")

        for (answer in listOf(Answer.Retry(0), Answer.RateLimited(60), Answer.Refused(403))) {
            coEvery { api.mapLayers() } returns answer
            layers.refresh()
            assertEquals(StoredLayers(aerial, "a"), layers.stored())
        }

        layers.pick(null)
        assertEquals(StoredLayers(aerial, null), layers.stored())
    }

    @Test
    fun `a phone the server removed has no layers, and neither does one on a server without them`() = runBlocking {
        coEvery { api.mapLayers() } returns Answer.Ok(aerial)
        layers.refresh()
        coEvery { api.mapLayers() } returns Answer.Refused(401)
        layers.refresh()
        assertEquals("[]", layers.stored().layers)
    }

    @Test
    fun `an answer that arrives after unpairing is dropped, also once the phone is paired again`() = runBlocking {
        coEvery { api.mapLayers() } answers { stored.clear(); Answer.Ok(aerial) }
        layers.refresh()
        layers.pick("a")
        assertEquals(emptyMap<String, String>(), stored)

        stored[KEY_COLOTA_SERVER_URL] = "https://colota.example"
        stored[KEY_COLOTA_DEVICE_TOKEN] = "token"
        coEvery { api.mapLayers() } answers { stored[KEY_COLOTA_DEVICE_TOKEN] = "other"; Answer.Ok(aerial) }
        layers.refresh()
        assertEquals(StoredLayers(null, null), layers.stored())
    }
}
