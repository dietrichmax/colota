package com.Colota.colotaserver.live

import com.Colota.util.AppLogger
import com.Colota.util.SecureStorageHelper
import com.Colota.util.SecureStorageHelper.Companion.KEY_COLOTA_LIVE_LINKS
import io.mockk.Runs
import io.mockk.every
import io.mockk.just
import io.mockk.mockk
import io.mockk.mockkObject
import io.mockk.unmockkObject
import org.junit.After
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

class LiveLinksTest {

    private val stored = mutableMapOf<String, String>()
    private val storage = mockk<SecureStorageHelper> {
        every { getString(any(), any()) } answers { stored[firstArg()] ?: secondArg() }
        every { commitStrings(any()) } answers { stored.putAll(firstArg()) }
    }
    private val links = LiveLinks(storage)

    @Before
    fun setUp() {
        mockkObject(AppLogger)
        every { AppLogger.e(any(), any(), any()) } just Runs
    }

    @After
    fun tearDown() = unmockkObject(AppLogger)

    private fun link(id: String, endsAt: Long = 100) = LiveLink(id, ByteArray(32) { it.toByte() }, 10, endsAt, 5)

    @Test
    fun `a link keeps its key and cursor across reads, since the key can't be fetched again`() {
        links.add(link("a"))
        links.sent("a", 42)
        val read = LiveLinks(storage).all().single()
        assertArrayEquals(ByteArray(32) { it.toByte() }, read.key)
        assertEquals(42L, read.after)
        assertEquals(100L, read.endsAt)
    }

    @Test
    fun `an ending link no longer runs, and only a running link's end changes what the phone shows`() {
        links.add(link("a"))
        links.add(link("b", endsAt = 200))
        links.markEnding("a")
        assertEquals(listOf("b"), links.running(50).map { it.id })

        assertFalse("An ending link was already off the notification", links.dropEnded(150))
        assertEquals(listOf("b"), links.all().map { it.id })
        assertTrue(links.dropEnded(200))
        assertTrue(links.all().isEmpty())
    }

    @Test
    fun `unreadable links read as none instead of stopping the service`() {
        stored[KEY_COLOTA_LIVE_LINKS] = "[{\"id\":\"a\"}]"
        assertTrue(links.all().isEmpty())
        stored[KEY_COLOTA_LIVE_LINKS] = "[{\"id\":\"a\",\"key\":\"%%\",\"createdAt\":1,\"endsAt\":2,\"after\":0,\"ending\":false}]"
        assertTrue(links.all().isEmpty())
    }
}
