package com.Colota.colotaserver

import com.Colota.colotaserver.ColotaApi
import com.Colota.util.SecureStorageHelper
import com.Colota.util.SecureStorageHelper.Companion.KEY_COLOTA_DEVICE_TOKEN
import com.Colota.util.SecureStorageHelper.Companion.KEY_COLOTA_SERVER_URL
import io.mockk.every
import io.mockk.mockk
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Test

class PairedClientTest {

    private val stored = mutableMapOf<String, String>()
    private val storage = mockk<SecureStorageHelper> {
        every { getString(any(), any()) } answers { stored[firstArg()] ?: secondArg() }
    }
    private val client = mockk<ColotaApi>()
    private val built = mutableListOf<Pair<String, String?>>()
    private val api = { url: String, token: String? -> built += url to token; client }

    @Test
    fun `a paired phone gets a client for its server with its token`() {
        stored += mapOf(KEY_COLOTA_SERVER_URL to "https://colota.example", KEY_COLOTA_DEVICE_TOKEN to "token")
        assertSame(client, storage.pairedClient(api))
        assertEquals(listOf("https://colota.example" to "token"), built)
    }

    @Test
    fun `a phone missing the address or the token gets none, so no request goes out without a token`() {
        assertNull(storage.pairedClient(api))
        stored[KEY_COLOTA_SERVER_URL] = "https://colota.example"
        assertNull(storage.pairedClient(api))
        stored.clear()
        stored[KEY_COLOTA_DEVICE_TOKEN] = "token"
        assertNull(storage.pairedClient(api))
        assertEquals(emptyList<Pair<String, String?>>(), built)
    }
}
