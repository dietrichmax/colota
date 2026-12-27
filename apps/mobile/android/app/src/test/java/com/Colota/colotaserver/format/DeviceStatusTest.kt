package com.Colota.colotaserver.format

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** The status the browser reads: always 512 bytes of JSON, whatever Android names the phone. */
class DeviceStatusTest {

    private val status = DeviceStatus("Pixel 7", "16", "1.23.0", true, true, true, true, false, 0, null)

    private fun read(plaintext: ByteArray) = JSONObject(String(plaintext, Charsets.UTF_8).trimEnd(' '))

    @Test
    fun `no unsent point leaves the time of the oldest null, as the browser expects`() {
        val json = read(status.plaintext(1_796_025_900))
        assertEquals(0, json.getInt("unsent"))
        assertTrue(json.isNull("unsentSince"))
        assertEquals(1_796_025_900L, json.getLong("sealed"))
    }

    @Test
    fun `a model with quotes, backslashes and control characters stays one JSON string`() {
        val model = "Tab \"S9\" \\ FE\n\u0001"
        assertEquals(model, read(status.copy(model = model).plaintext(0)).getString("model"))
    }

    @Test
    fun `a model too long for the status is shortened to fit, never inside a character`() {
        val model = "Pixel " + "😀".repeat(300)
        val plaintext = status.copy(model = model).plaintext(1_796_025_900)

        assertEquals(DeviceStatus.SIZE, plaintext.size)
        val shown = read(plaintext).getString("model")
        // A split character would read back as a replacement, which no prefix of the model holds.
        assertTrue("The model keeps its start and whole characters", model.startsWith(shown) && shown.length > 6)
        assertEquals("The rest of the status is whole", "1.23.0", read(plaintext).getString("app"))
    }
}
