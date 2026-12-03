/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

package com.Colota.sync.colota

import android.content.ContentValues
import android.database.Cursor
import android.database.sqlite.SQLiteDatabase
import com.Colota.data.ColotaTables.PENDING
import com.Colota.data.ColotaTables.STORED
import com.Colota.data.ColotaTables.BLOCKS
import com.Colota.data.ColotaTables.DAYS
import com.Colota.data.ColotaTables.KEY_COPIES
import com.Colota.data.ColotaTables.STATE
import com.Colota.data.DatabaseHelper
import com.Colota.data.DatabaseHelper.Companion.TABLE_LOCATIONS
import com.Colota.sync.colota.BlockPoint.Companion.UNKNOWN
import com.Colota.sync.colota.DayBlocks.SECONDS_PER_DAY
import com.Colota.util.AppLogger
import java.time.DateTimeException
import java.time.ZoneId
import java.time.ZoneOffset
import kotlin.math.abs
import kotlin.math.roundToInt

/**
 * Seals this phone's points into Colota Server blocks and keeps each block and key copy until the server holds it.
 * Saving a block with its new key copies and its day is one transaction, so a crash keeps all or none.
 */
class ColotaSync(
    private val dbHelper: DatabaseHelper,
    private val keys: ColotaKeys,
    private val maxPendingBytes: Int = MAX_PENDING_BYTES
) {

    companion object {
        private const val TAG = "ColotaSync"
        // The server takes days from 2000-01-01 to tomorrow.
        private const val FIRST_DAY = 10_957
        // About one upload; the next pass seals more once these are sent, so old history isn't held twice at once.
        private const val MAX_PENDING_BYTES = 4 * 1024 * 1024
        private const val IDS_PER_STEP = 50_000L
        private val knownZones by lazy { ZoneId.getAvailableZoneIds() }
        // Every instance shares one database, and a pass reads a day before it writes it.
        private val PASS = Any()

        /** An IANA name for a zone ID; a fixed offset becomes its `Etc/GMT` zone, or UTC without a whole hour. */
        internal fun ianaZone(id: String?): String {
            if (id == null) return "UTC"
            if (id in knownZones) return id
            val offset = try {
                ZoneId.of(id).normalized() as? ZoneOffset
            } catch (e: DateTimeException) {
                null
            } ?: return "UTC"
            val hours = offset.totalSeconds / 3600
            return when {
                offset.totalSeconds % 3600 != 0 || hours == 0 -> "UTC"
                // Etc zones count the other way round: Etc/GMT-5 is five hours ahead of UTC.
                else -> "Etc/GMT${if (hours > 0) "-" else "+"}${abs(hours)}"
            }
        }
    }

    private class Day(val series: String, val uploadBase: Long, val keyId: String?, val sealedKey: String?)

    /** Starts the sync state for [card], the card registered with this phone's keys. Throws if one exists. */
    fun start(card: Card) {
        dbHelper.requireNotRestoring()
        val values = ContentValues().apply {
            put("id", 1)
            put("account", card.account)
            put("device", card.device)
            put("generation", card.generation)
            put("root", card.root)
            put("recovery", card.recovery)
            put("kem", card.kem)
            put("sign", card.sign)
            put("seen_id", 0)
        }
        dbHelper.writableDatabase.insertOrThrow(STATE, null, values)
    }

    /**
     * Seals the next block of each day that has new points, blocks to combine or is over, newest day first, until
     * [maxPendingBytes] wait to be sent. Returns how many blocks it sealed. Throws on a Keystore failure; retry later.
     */
    fun seal(nowSeconds: Long): Int {
        synchronized(PASS) {
            dbHelper.requireNotRestoring()
            val db = dbHelper.writableDatabase
            val card = card(db) ?: return 0
            val phone = keys.phone() ?: return 0
            if (!belongsTo(card, phone)) {
                AppLogger.w(TAG, "The sync state belongs to other keys, nothing sealed")
                return 0
            }
            giveNewPointsTheirDays(db)
            var pending = pendingBytes(db)
            var sealed = 0
            for (day in daysToSeal(db, nowSeconds)) {
                if (pending >= maxPendingBytes) break
                try {
                    val bytes = sealDay(db, card, phone, day, nowSeconds) ?: continue
                    pending += bytes
                    sealed++
                } catch (e: IllegalArgumentException) {
                    // The day stays dirty and is tried again; the other days go on.
                    AppLogger.e(TAG, "Day $day not sealed", e)
                }
            }
            return sealed
        }
    }

    private fun card(db: SQLiteDatabase): Card? =
        db.rawQuery("SELECT account, device, generation, root, recovery, kem, sign FROM $STATE", null).use {
            if (!it.moveToFirst()) return null
            Card(
                it.getString(0), it.getString(1), it.getInt(2), it.getString(3), it.getString(4), it.getString(5),
                it.getString(6)
            )
        }

    /** A database restored from another phone or account holds a card this phone's keys can't sign for. */
    private fun belongsTo(card: Card, phone: PhoneKeys) =
        card.kem == phone.kemPublic() && card.sign == phone.signPublic()

    /** Marks the days of every point saved since the last pass, imported or late ones included, as dirty. */
    private fun giveNewPointsTheirDays(db: SQLiteDatabase) {
        val newest = db.rawQuery("SELECT MAX(id) FROM $TABLE_LOCATIONS", null).use { it.moveToFirst(); it.getLong(0) }
        // In steps, so the first pass over years of history doesn't hold up recording for its whole scan.
        while (inTransaction(db) { markStep(db, newest) }) Unit
    }

    /** Marks the days of the next [IDS_PER_STEP] ids up to [newest]; false once there are none. */
    private fun markStep(db: SQLiteDatabase, newest: Long): Boolean {
        val seen = db.rawQuery("SELECT seen_id FROM $STATE", null).use { it.moveToFirst(); it.getLong(0) }
        if (newest <= seen) return false
        val upTo = minOf(newest, seen + IDS_PER_STEP)
        val days = db.rawQuery(
            "SELECT DISTINCT timestamp / $SECONDS_PER_DAY FROM $TABLE_LOCATIONS WHERE id > ? AND id <= ?",
            arrayOf(seen.toString(), upTo.toString())
        ).use { buildList { while (it.moveToNext()) add(it.getLong(0)) } }
        for (day in days) {
            // Numbers count from the day's first point, so the server doesn't learn how many points the phone holds.
            db.execSQL(
                "INSERT OR IGNORE INTO $DAYS (day, series, upload_base, dirty, over) " +
                    "SELECT ?, ?, MIN(id) - 1, 1, 0 FROM $TABLE_LOCATIONS WHERE timestamp >= ? AND timestamp < ?",
                arrayOf<Any>(day, ColotaObjects.newSeries(), day * SECONDS_PER_DAY, (day + 1) * SECONDS_PER_DAY)
            )
            db.execSQL("UPDATE $DAYS SET dirty = 1 WHERE day = ?", arrayOf(day))
        }
        db.execSQL("UPDATE $STATE SET seen_id = ?", arrayOf(upTo))
        return true
    }

    private fun pendingBytes(db: SQLiteDatabase): Long =
        db.rawQuery("SELECT COALESCE(SUM(LENGTH(bytes)), 0) FROM $BLOCKS WHERE state = $PENDING", null)
            .use { it.moveToFirst(); it.getLong(0) }

    private fun daysToSeal(db: SQLiteDatabase, nowSeconds: Long): List<Int> {
        val tomorrow = nowSeconds / SECONDS_PER_DAY + 1
        return db.rawQuery(
            "SELECT day, dirty FROM $DAYS WHERE (dirty = 1 OR over = 0) AND day BETWEEN ? AND ? ORDER BY day DESC",
            arrayOf(FIRST_DAY.toString(), tomorrow.toString())
        ).use {
            buildList {
                while (it.moveToNext()) {
                    val day = it.getInt(0)
                    if (it.getInt(1) == 1 || DayBlocks.isOver(day, nowSeconds)) add(day)
                }
            }
        }
    }

    /**
     * The size of the sealed block, or null when the day has nothing to seal now. Reading, the Keystore and sealing
     * run outside the write lock so recording isn't held up, which is safe because only one pass runs at a time.
     */
    private fun sealDay(db: SQLiteDatabase, card: Card, phone: PhoneKeys, day: Int, nowSeconds: Long): Int? {
        val row = dayRow(db, day)
        val blocks = blocks(db, day, row.series)
        val dayOver = DayBlocks.isOver(day, nowSeconds)
        val next = DayBlocks.next(dayOver, blocks, points(db, day, row.uploadBase))
        val oldKey = if (next?.kind == BlockHeader.SYNC) dayKey(row) else null
        val key = oldKey ?: ColotaObjects.newDayKey()
        val newKey = next != null && oldKey == null
        val copies = if (newKey) DayBlocks.keyCopies(card, day, key, phone.sign) else emptyList()
        val sealedKey = if (newKey) keys.sealDayKey(key) else null
        val bytes = next?.let { DayBlocks.seal(it, card, row.series, day, key, nowSeconds, phone.sign) }
        return inTransaction(db) {
            if (next != null && bytes != null) {
                saveBlock(db, day, row.series, next, bytes)
                for ((reader, copy) in listOf(card.kem, card.recovery).zip(copies)) {
                    db.insertOrThrow(KEY_COPIES, null, ContentValues().apply {
                        put("key_id", key.id)
                        put("reader", reader)
                        put("day", day)
                        put("bytes", copy)
                    })
                }
                if (sealedKey != null) {
                    db.execSQL(
                        "UPDATE $DAYS SET key_id = ?, sealed_key = ? WHERE day = ?",
                        arrayOf<Any>(key.id, sealedKey, day)
                    )
                }
            }
            db.execSQL("UPDATE $DAYS SET dirty = 0, over = ? WHERE day = ?", arrayOf(if (dayOver) 1 else 0, day))
            bytes?.size
        }
    }

    private fun dayRow(db: SQLiteDatabase, day: Int): Day =
        db.rawQuery("SELECT series, upload_base, key_id, sealed_key FROM $DAYS WHERE day = ?", arrayOf(day.toString()))
            .use { it.moveToFirst(); Day(it.getString(0), it.getLong(1), it.getString(2), it.getString(3)) }

    private fun points(db: SQLiteDatabase, day: Int, uploadBase: Long): List<BlockPoint> = db.rawQuery(
        "SELECT id, timestamp, latitude, longitude, accuracy, altitude, speed, bearing, battery, battery_status, " +
            "time_zone, note FROM $TABLE_LOCATIONS WHERE timestamp >= ? AND timestamp < ? ORDER BY timestamp, id",
        arrayOf((day * SECONDS_PER_DAY).toString(), ((day + 1) * SECONDS_PER_DAY).toString())
    ).use { cursor ->
        buildList {
            while (cursor.moveToNext()) {
                // Ids only rise and are never reused, so a point saved later always lands above the day's blocks.
                val upload = cursor.getLong(0) - uploadBase
                require(upload in 1..Int.MAX_VALUE) { "Upload number $upload out of range" }
                add(point(cursor, day, upload.toInt()))
            }
        }
    }

    private fun saveBlock(db: SQLiteDatabase, day: Int, series: String, next: NextBlock, bytes: ByteArray) {
        db.insertOrThrow(BLOCKS, null, ContentValues().apply {
            put("hash", ColotaObjects.hash(bytes))
            put("day", day)
            put("series", series)
            put("first", next.first)
            put("last", next.last)
            put("count", next.points.size)
            put("kind", next.kind)
            put("replaces", next.replaces.joinToString(" "))
            put("bytes", bytes)
            put("state", PENDING)
        })
    }

    private fun blocks(db: SQLiteDatabase, day: Int, series: String): List<LocalBlock> = db.rawQuery(
        "SELECT hash, first, last, count, kind, replaces, state FROM $BLOCKS WHERE day = ? AND series = ?",
        arrayOf(day.toString(), series)
    ).use {
        buildList {
            while (it.moveToNext()) {
                val kind = it.getString(4)
                add(
                    LocalBlock(
                        hash = it.getString(0), first = it.getInt(1), last = it.getInt(2), count = it.getInt(3),
                        kind = kind, combined = kind == BlockHeader.SYNC && it.getString(5).isNotEmpty(),
                        stored = it.getInt(6) == STORED
                    )
                )
            }
        }
    }

    /** The day's key for another sync block, or null when there is none or the Keystore no longer opens it. */
    private fun dayKey(row: Day): DayKey? {
        val id = row.keyId ?: return null
        val sealed = row.sealedKey ?: return null
        return keys.openDayKey(id, sealed)?.let { DayKey(id, it) }
    }

    /** One row as FORMATS.md stores a point: rounded to its column's unit, anything missing or impossible unknown. */
    private fun point(cursor: Cursor, day: Int, upload: Int) = BlockPoint(
        time = (cursor.getLong(1) - day * SECONDS_PER_DAY).toInt(),
        lat = cursor.scaled(2, 1e7),
        lon = cursor.scaled(3, 1e7),
        accuracy = cursor.scaled(4, 1.0),
        altitude = cursor.scaled(5, 1.0),
        speed = cursor.scaled(6, 100.0),
        bearing = cursor.scaled(7, 10.0),
        battery = cursor.scaled(8, 1.0).takeIf { it in 0..100 } ?: UNKNOWN,
        batteryStatus = cursor.scaled(9, 1.0).takeIf { it in 1..3 } ?: UNKNOWN,
        zone = ianaZone(cursor.getString(10)),
        note = cursor.getString(11),
        upload = upload
    )

    private fun Cursor.scaled(column: Int, factor: Double): Int {
        if (isNull(column)) return UNKNOWN
        val value = getDouble(column) * factor
        // Also false for NaN and infinity.
        return if (abs(value) < Int.MAX_VALUE) value.roundToInt() else UNKNOWN
    }

    private inline fun <T> inTransaction(db: SQLiteDatabase, block: () -> T): T {
        db.beginTransaction()
        try {
            return block().also { db.setTransactionSuccessful() }
        } finally {
            db.endTransaction()
        }
    }
}
