/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

package com.Colota.importer

import android.database.Cursor
import android.database.DatabaseUtils
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteFullException
import android.database.sqlite.SQLiteStatement
import java.io.Closeable
import java.io.File

/** One import's rows between preview and commit, in a database file of their own, so a file of millions of points never sits in memory. */
class ImportStaging private constructor(
    private val file: File,
    private val freeBytes: () -> Long,
) : Closeable {

    companion object {
        const val PAGE_ROWS = 5_000

        /** A new staging file in [cacheDir]; whatever a killed process left there goes first. */
        fun create(cacheDir: File, freeBytes: () -> Long = cacheDir::getUsableSpace): ImportStaging {
            val dir = File(cacheDir, "import")
            dir.deleteRecursively()
            dir.mkdirs()
            return ImportStaging(File(dir, "rows.db"), freeBytes)
        }

        private const val MIN_FREE_BYTES = 50L * 1024 * 1024
    }

    private val db = SQLiteDatabase.openOrCreateDatabase(file, null).apply {
        rawQuery("PRAGMA journal_mode = OFF", null).use { it.moveToFirst() }
        execSQL("PRAGMA synchronous = OFF")
        // The dedup key is the primary key, so a file's own duplicates fold as they arrive and the first copy stays.
        execSQL(
            "CREATE TABLE rows (ts INTEGER NOT NULL, lat_e6 INTEGER NOT NULL, lon_e6 INTEGER NOT NULL, " +
                "latitude REAL NOT NULL, longitude REAL NOT NULL, accuracy INTEGER, altitude INTEGER, speed INTEGER, " +
                "bearing REAL, battery INTEGER, note TEXT, battery_status INTEGER, zone TEXT, " +
                "PRIMARY KEY (ts, lat_e6, lon_e6)) WITHOUT ROWID"
        )
    }

    fun fill(read: ((ImportRow) -> Unit) -> Unit): Int {
        var offered = 0
        db.compileStatement("INSERT OR IGNORE INTO rows VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").use { insert ->
            db.beginTransaction()
            try {
                read { row ->
                    bind(insert, row)
                    insert.executeInsert()
                    // A small archive can unpack to any number of rows, and the commit's copy with its index is larger.
                    if (++offered % PAGE_ROWS == 0 && freeBytes() < MIN_FREE_BYTES + 2 * file.length()) {
                        throw SQLiteFullException()
                    }
                }
                db.setTransactionSuccessful()
            } finally {
                db.endTransaction()
            }
        }
        return offered
    }

    internal fun remove(read: ((DedupKey) -> Unit) -> Unit) {
        db.compileStatement("DELETE FROM rows WHERE ts = ? AND lat_e6 = ? AND lon_e6 = ?").use { delete ->
            db.beginTransaction()
            try {
                read { key ->
                    delete.bindLong(1, key.ts)
                    delete.bindLong(2, key.latE6)
                    delete.bindLong(3, key.lonE6)
                    delete.executeUpdateDelete()
                }
                db.setTransactionSuccessful()
            } finally {
                db.endTransaction()
            }
        }
    }

    fun count(): Int = DatabaseUtils.queryNumEntries(db, "rows").toInt()

    fun range(): LongRange? = db.rawQuery("SELECT min(ts), max(ts) FROM rows", null).use { c ->
        c.moveToFirst()
        if (c.isNull(0)) null else c.getLong(0)..c.getLong(1)
    }

    fun forEachPage(use: (List<ImportRow>) -> Unit) {
        var after: DedupKey? = null
        while (true) {
            val page = page(after)
            if (page.isEmpty()) return
            use(page)
            after = page.last().let { LocationImporter.dedupKey(it.timestamp, it.latitude, it.longitude) }
        }
    }

    // Keyset paging: an OFFSET, or one cursor over every row, makes Android run the query again from the start.
    private fun page(after: DedupKey?): List<ImportRow> {
        val where = if (after == null) "" else "WHERE (ts, lat_e6, lon_e6) > (?, ?, ?)"
        val args = after?.let { arrayOf(it.ts.toString(), it.latE6.toString(), it.lonE6.toString()) }
        return db.rawQuery("SELECT * FROM rows $where ORDER BY ts, lat_e6, lon_e6 LIMIT $PAGE_ROWS", args).use { c ->
            buildList {
                while (c.moveToNext()) {
                    add(
                        ImportRow(
                            timestamp = c.getLong(0),
                            latitude = c.getDouble(3),
                            longitude = c.getDouble(4),
                            accuracy = c.intOrNull(5),
                            altitude = c.intOrNull(6),
                            speed = c.intOrNull(7),
                            bearing = if (c.isNull(8)) null else c.getDouble(8),
                            battery = c.intOrNull(9),
                            note = c.getString(10),
                            batteryStatus = c.intOrNull(11),
                            zone = c.getString(12),
                        )
                    )
                }
            }
        }
    }

    override fun close() {
        if (!db.isOpen) return
        db.close()
        SQLiteDatabase.deleteDatabase(file)
    }

    private fun bind(insert: SQLiteStatement, row: ImportRow) {
        val key = LocationImporter.dedupKey(row.timestamp, row.latitude, row.longitude)
        insert.bindLong(1, key.ts)
        insert.bindLong(2, key.latE6)
        insert.bindLong(3, key.lonE6)
        insert.bindDouble(4, row.latitude)
        insert.bindDouble(5, row.longitude)
        insert.bindInt(6, row.accuracy)
        insert.bindInt(7, row.altitude)
        insert.bindInt(8, row.speed)
        if (row.bearing != null) insert.bindDouble(9, row.bearing) else insert.bindNull(9)
        insert.bindInt(10, row.battery)
        if (row.note != null) insert.bindString(11, row.note) else insert.bindNull(11)
        insert.bindInt(12, row.batteryStatus)
        if (row.zone != null) insert.bindString(13, row.zone) else insert.bindNull(13)
    }

    private fun SQLiteStatement.bindInt(index: Int, value: Int?) =
        if (value != null) bindLong(index, value.toLong()) else bindNull(index)

    private fun Cursor.intOrNull(index: Int): Int? = if (isNull(index)) null else getInt(index)
}
