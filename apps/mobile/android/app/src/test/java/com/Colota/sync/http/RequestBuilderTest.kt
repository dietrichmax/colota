package com.Colota.sync.http

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Test

class RequestBuilderTest {

    @Test
    fun `a custom Connection header cannot switch connection reuse back on`() {
        for (isGet in listOf(false, true)) {
            val connection = RequestBuilder.open(java.net.URL("http://127.0.0.1:9/"), isGet, mapOf("Connection" to "keep-alive")) { null }

            assertEquals("close", connection.getRequestProperty("Connection"))
        }
    }

    // Only Android follows a streamed POST, the JVM does not, so a test server can't show this.
    @Test
    fun `a POST does not follow a redirect, or a login page would answer for the server`() {
        val connection = RequestBuilder.open(java.net.URL("http://127.0.0.1:9/"), isGet = false, emptyMap()) { null }

        assertFalse(connection.instanceFollowRedirects)
    }
}
