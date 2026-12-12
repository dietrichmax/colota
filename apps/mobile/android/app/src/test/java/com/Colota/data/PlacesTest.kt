package com.Colota.data

import androidx.test.core.app.ApplicationProvider
import com.Colota.util.AppLogger
import io.mockk.Runs
import io.mockk.every
import io.mockk.just
import io.mockk.mockkObject
import io.mockk.unmockkObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

@RunWith(RobolectricTestRunner::class)
class PlacesTest {

    private lateinit var db: DatabaseHelper

    @Before
    fun setUp() {
        resetSingleton()
        db = DatabaseHelper.getInstance(ApplicationProvider.getApplicationContext())
        mockkObject(AppLogger)
        every { AppLogger.i(any(), any()) } just Runs
    }

    @After
    fun tearDown() {
        db.close()
        resetSingleton()
        unmockkObject(AppLogger)
    }

    private fun resetSingleton() {
        DatabaseHelper::class.java.getDeclaredField("INSTANCE").apply { isAccessible = true }.set(null, null)
    }

    @Test
    fun `a phone without places reads no list`() {
        assertNull(db.readPlaces())
    }

    @Test
    fun `the first save stores the list`() {
        assertTrue(db.replacePlaces(null, HOME))

        assertEquals(HOME, db.readPlaces())
    }

    @Test
    fun `a save from the list it read replaces it`() {
        db.replacePlaces(null, HOME)

        assertTrue(db.replacePlaces(HOME, HOME_AND_WORK))

        assertEquals(HOME_AND_WORK, db.readPlaces())
    }

    @Test
    fun `two first saves from the same empty read keep the first, so the second rereads instead of dropping it`() {
        db.replacePlaces(null, HOME)

        assertFalse(db.replacePlaces(null, WORK))

        assertEquals(HOME, db.readPlaces())
    }

    @Test
    fun `a save from a list changed since is refused and keeps the change`() {
        db.replacePlaces(null, HOME)
        db.replacePlaces(HOME, HOME_AND_WORK)

        assertFalse(db.replacePlaces(HOME, WORK))

        assertEquals(HOME_AND_WORK, db.readPlaces())
    }

    @Test
    fun `place IDs are 16 random bytes as the browser reads them`() {
        val ids = List(50) { newPlaceId() }

        ids.forEach { assertTrue(it, Regex("^[A-Za-z0-9_-]{21}[AQgw]$").matches(it)) }
        assertEquals(ids.size, ids.toSet().size)
    }

    private companion object {
        const val HOME = """{"places":[{"id":"home"}]}"""
        const val WORK = """{"places":[{"id":"work"}]}"""
        const val HOME_AND_WORK = """{"places":[{"id":"home"},{"id":"work"}]}"""
    }
}
