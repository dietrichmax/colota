package com.Colota.importer

import android.content.Context
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteFullException
import androidx.test.core.app.ApplicationProvider
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import java.io.File

@RunWith(RobolectricTestRunner::class)
class ImportStagingTest {

    private val cacheDir: File = ApplicationProvider.getApplicationContext<Context>().cacheDir
    private lateinit var staging: ImportStaging

    @Before
    fun setUp() {
        staging = ImportStaging.create(cacheDir)
    }

    @After
    fun tearDown() {
        staging.close()
    }

    private fun row(ts: Long, lat: Double = 52.5, lon: Double = 13.4, accuracy: Int? = null) =
        ImportRow(ts, lat, lon, accuracy, null, null, null, null)

    private fun staged(): List<ImportRow> = buildList { staging.forEachPage { addAll(it) } }

    @Test
    fun `a file's own duplicate is stored once and the first copy stays`() {
        val offered = staging.fill { out ->
            out(row(1_000L, accuracy = 5))
            out(row(1_000L, accuracy = 9))
        }

        assertEquals("both rows count as parsed", 2, offered)
        assertEquals(listOf(5), staged().map { it.accuracy })
    }

    @Test
    fun `every column comes back as it went in, unknowns included`() {
        val full = ImportRow(1_000L, 52.123456789, 13.987654321, 5, 30, 2, 181.5, 80, "a note", 2, "Etc/GMT-1")
        val bare = row(2_000L)

        staging.fill { out ->
            out(full)
            out(bare)
        }

        assertEquals(listOf(full, bare), staged())
    }

    @Test
    fun `pages hand every row over once, in time order, however many pages it takes`() {
        // Newest first, three rows a second and two of them on one latitude: page ends fall inside a second on each key column.
        val rows = (0..ImportStaging.PAGE_ROWS).reversed().flatMap { i ->
            listOf(row(1_000L + i, lat = 52.6), row(1_000L + i, lon = 13.5), row(1_000L + i))
        }
        staging.fill { out -> rows.forEach(out) }

        val pages = mutableListOf<List<ImportRow>>()
        staging.forEachPage { pages.add(it) }

        assertEquals(4, pages.size)
        assertEquals(rows.sortedWith(compareBy({ it.timestamp }, { it.latitude }, { it.longitude })), pages.flatten())
    }

    @Test
    fun `the range spans the staged seconds and is null while nothing is staged`() {
        assertNull(staging.range())

        staging.fill { out ->
            out(row(3_000L))
            out(row(1_000L))
        }

        assertEquals(1_000L..3_000L, staging.range())
    }

    @Test
    fun `staging stops once the storage is nearly full, since a small archive can unpack to any size`() {
        var free = 60L * 1024 * 1024
        staging.close()
        staging = ImportStaging.create(cacheDir) { free }
        val page = ImportStaging.PAGE_ROWS

        // The space runs out while the second page of a file is read, and is still short for the next file.
        assertThrows(SQLiteFullException::class.java) {
            staging.fill { out -> repeat(2 * page) { if (it == page) free = 40L * 1024 * 1024; out(row(it.toLong())) } }
        }
        assertThrows(SQLiteFullException::class.java) {
            staging.fill { out -> repeat(page) { out(row(100_000L + it)) } }
        }
    }

    @Test
    fun `staging leaves room for twice its own size, since the commit's copy of the rows is larger`() {
        var free = Long.MAX_VALUE
        staging.close()
        staging = ImportStaging.create(cacheDir) { free }
        val page = ImportStaging.PAGE_ROWS
        val note = "n".repeat(3_000)
        staging.fill { out -> repeat(page) { out(row(it.toLong()).copy(note = note)) } }
        val staged = File(cacheDir, "import/rows.db").length()
        val needed = 50L * 1024 * 1024 + 2 * staged

        // A page of plain rows adds far less than the megabyte of slack.
        free = needed + 1024 * 1024
        assertEquals(page, staging.fill { out -> repeat(page) { out(row(100_000L + it)) } })
        free = needed - 1
        assertThrows(SQLiteFullException::class.java) {
            staging.fill { out -> repeat(page) { out(row(200_000L + it)) } }
        }
    }

    @Test
    fun `closing deletes the file, and a new staging clears what a killed process left`() {
        val dir = File(cacheDir, "import")
        staging.close()
        assertFalse(dir.listFiles().orEmpty().any { it.name.startsWith("rows.db") })

        SQLiteDatabase.openOrCreateDatabase(File(dir, "rows.db"), null).use { it.execSQL("CREATE TABLE rows (ts INTEGER)") }
        staging = ImportStaging.create(cacheDir)

        assertEquals(0, staging.count())
    }
}
