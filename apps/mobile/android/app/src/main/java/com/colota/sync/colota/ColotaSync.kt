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
import com.Colota.data.ColotaTables.FIRST_DAY
import com.Colota.data.ColotaTables.KEY_COPIES
import com.Colota.data.ColotaTables.STATE
import com.Colota.data.DatabaseHelper
import com.Colota.data.DatabaseHelper.Companion.TABLE_LOCATIONS
import com.Colota.sync.colota.BlockPoint.Companion.UNKNOWN
import com.Colota.sync.colota.DayBlocks.SECONDS_PER_DAY
import com.Colota.util.AppLogger
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.runInterruptible
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import java.time.DateTimeException
import java.time.ZoneId
import java.time.ZoneOffset
import java.util.Base64
import java.util.concurrent.locks.ReentrantLock
import kotlin.concurrent.withLock
import kotlin.math.abs
import kotlin.math.roundToInt

/**
 * Seals this phone's points into Colota Server blocks and keeps each block and key copy until the server holds it.
 * Saving a block with its new key copies and its day is one transaction, so a crash keeps all or none. A day the
 * server refuses is held with the result and seals and sends nothing until it is released.
 */
class ColotaSync(
    private val dbHelper: DatabaseHelper,
    private val keys: ColotaKeys,
    private val maxPendingBytes: Int = MAX_PENDING_BYTES,
    private val maxBodyBytes: Int = MAX_BODY_BYTES
) {

    companion object {
        private const val TAG = "ColotaSync"
        // About one upload, held days included, so a full account doesn't seal its whole history to wait here.
        private const val MAX_PENDING_BYTES = 4 * 1024 * 1024
        private const val IDS_PER_STEP = 50_000L
        // The server's limits for one upload: 4 MiB of JSON, 200 key copies and 100 blocks.
        private const val MAX_BODY_BYTES = 4 * 1024 * 1024
        private const val COPIES_PER_BATCH = 200
        private const val BLOCKS_PER_BATCH = 100
        private val knownZones by lazy { ZoneId.getAvailableZoneIds() }
        // Every instance shares one database, and a pass reads a day before it writes it.
        private val PASS = ReentrantLock()
        // Two passes sending at once would upload the same batch twice and apply late answers over newer ones.
        private val SENDING = Mutex()

        /**
         * Returns once no pass holds either lock, so none writes into a database being replaced or applies old answers
         * to the restored one; with the restore flag set, the next one throws before touching the database.
         */
        suspend fun awaitIdle() = SENDING.withLock { runInterruptible { PASS.lockInterruptibly(); PASS.unlock() } }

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

    private class Day(
        val series: String,
        val uploadBase: Long,
        val keyId: String?,
        val sealedKey: String?,
        val edits: Int
    )

    /** Starts the sync state for [card], signed as [cardBytes], with this phone's keys. Throws if one exists. */
    fun start(card: Card, cardBytes: ByteArray) {
        PASS.withLock {
            dbHelper.requireNotRestoring()
            insertState(card, cardBytes, baseId = 0)
        }
    }

    /**
     * Starts the sync state for a phone switch to [card], replacing a switch that never went through. Nothing is sealed
     * or sent until [registered], since the server takes the card only with the switch. Points at or below [floor]
     * are never sent, as the account's history is the server's; a switch that replaces an unconfirmed one keeps its
     * floor. Throws if an account exists or a restore replaced the database since [floor] was read.
     */
    fun startSwitch(card: Card, cardBytes: ByteArray, floor: Floor) {
        require(card.generation > 1) { "A switch needs a later card" }
        PASS.withLock {
            dbHelper.requireNotRestoring()
            // Restored points above the floor would go to the account.
            check(floor.database == DatabaseHelper.replacements) { "The database was replaced during the takeover" }
            val db = dbHelper.writableDatabase
            inTransaction(db) {
                val baseId = db.rawQuery(
                    "SELECT COALESCE((SELECT base_id FROM $STATE WHERE registered = 0 AND generation > 1), ?)",
                    arrayOf(floor.newestPoint.toString())
                ).use { it.moveToFirst(); it.getLong(0) }
                db.delete(STATE, "registered = 0 AND generation > 1", null)
                insertState(card, cardBytes, baseId)
            }
        }
    }

    /** The card of a phone switch that the server hasn't confirmed, signed as the bytes beside it. */
    fun pendingSwitch(): Pair<Card, ByteArray>? {
        val db = dbHelper.readableDatabase
        val bytes = db.rawQuery("SELECT card_bytes FROM $STATE WHERE registered = 0 AND generation > 1", null)
            .use { if (it.moveToFirst()) it.getBlob(0) else null } ?: return null
        return card(db)!! to bytes
    }

    /** The server took the card signed as [cardBytes], by registering it or with a phone switch, so syncing starts. */
    fun registered(cardBytes: ByteArray) = PASS.withLock {
        dbHelper.requireNotRestoring()
        val update = dbHelper.writableDatabase.compileStatement("UPDATE $STATE SET registered = 1 WHERE card_bytes = ?")
        update.bindBlob(1, cardBytes)
        check(update.executeUpdateDelete() == 1) { "The sync state holds another card" }
    }

    private fun insertState(card: Card, cardBytes: ByteArray, baseId: Long) {
        val values = ContentValues().apply {
            put("id", 1)
            put("account", card.account)
            put("device", card.device)
            put("generation", card.generation)
            put("root", card.root)
            put("recovery", card.recovery)
            put("kem", card.kem)
            put("sign", card.sign)
            put("card_bytes", cardBytes)
            put("registered", 0)
            put("seen_id", baseId)
            put("base_id", baseId)
        }
        dbHelper.writableDatabase.insertOrThrow(STATE, null, values)
    }

    /**
     * Seals the next block of each day that has new points, blocks to combine or is over, newest day first, until
     * [maxPendingBytes] wait to be sent. Returns how many blocks it sealed. Throws on a Keystore failure; retry later.
     */
    fun seal(nowSeconds: Long): Int {
        PASS.withLock {
            dbHelper.requireNotRestoring()
            val db = dbHelper.writableDatabase
            val card = card(db) ?: return 0
            val phone = keys.phone() ?: return 0
            if (!phone.owns(card)) {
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

    /** The newest point when a takeover begins, and which database it was read from. */
    data class Floor(val newestPoint: Long, val database: Int)

    fun floor(): Floor {
        val database = DatabaseHelper.replacements
        return Floor(newestPoint(), database)
    }

    private fun newestPoint(): Long =
        dbHelper.readableDatabase.rawQuery("SELECT COALESCE(MAX(id), 0) FROM $TABLE_LOCATIONS", null)
            .use { it.moveToFirst(); it.getLong(0) }

    /** Whether this phone has a sync state, so creating another account would replace the words of this one. */
    fun started(): Boolean =
        dbHelper.readableDatabase.rawQuery("SELECT 1 FROM $STATE", null).use { it.moveToFirst() }

    /**
     * Registers the card if the server hasn't taken it yet, then seals and sends the waiting key copies and blocks of
     * every day that isn't held, the same bytes until the server answers for them, until a round settles nothing.
     * Answers Ok, or the first other answer as [ColotaApi] gives it.
     */
    suspend fun sync(api: ColotaApi, now: () -> Long = { System.currentTimeMillis() / 1000 }): Answer<Unit> =
        SENDING.withLock {
            if (withContext(Dispatchers.IO) { pendingSwitch() } != null) {
                AppLogger.w(TAG, "The phone switch isn't finished, nothing sent")
                return@withLock Answer.Ok(Unit)
            }
            register(api).let { if (it is Answer.Ok) rounds(api, now) else it }
        }

    /** The server refuses uploads from a phone not on its card, so the card goes first, the same bytes each time. */
    private suspend fun register(api: ColotaApi): Answer<Unit> {
        val cardBytes = withContext(Dispatchers.IO) {
            val db = dbHelper.readableDatabase
            val bytes = db.rawQuery("SELECT card_bytes FROM $STATE WHERE registered = 0 AND generation = 1", null)
                .use { if (it.moveToFirst()) it.getBlob(0) else null } ?: return@withContext null
            // A card restored from another phone would make this token its phone, without the keys to sign for it.
            val phone = keys.phone()
            if (phone == null || !phone.owns(card(db)!!)) {
                AppLogger.w(TAG, "The sync state belongs to other keys, not registered")
                return@withContext null
            }
            bytes
        } ?: return Answer.Ok(Unit)
        val answer = api.register(cardBytes)
        if (answer is Answer.Ok) withContext(Dispatchers.IO) { registered(cardBytes) }
        return answer
    }

    private suspend fun rounds(api: ColotaApi, now: () -> Long): Answer<Unit> {
        while (true) {
            val nowSeconds = now()
            val batch = withContext(Dispatchers.IO) {
                seal(nowSeconds)
                nextBatch(dbHelper.readableDatabase, nowSeconds)
            }
            if (batch.copies.isEmpty() && batch.blocks.isEmpty()) return Answer.Ok(Unit)
            val answer = api.upload(batch.copies.map { it.bytes }, batch.blocks.map { it.bytes })
            val uploaded = when (answer) {
                is Answer.Ok -> answer.value
                is Answer.Refused -> return answer
                is Answer.RateLimited -> return answer
                is Answer.Retry -> return answer
            }
            // Blocks still missing a key copy would come back unchanged, so a round that settled nothing ends.
            if (withContext(Dispatchers.IO) { apply(batch, uploaded, nowSeconds) } == 0) return Answer.Ok(Unit)
        }
    }

    /** Lets every held day send and seal again, for a sync the user asked for. */
    fun release() = PASS.withLock {
        dbHelper.requireNotRestoring()
        dbHelper.writableDatabase.execSQL("UPDATE $DAYS SET refused = NULL, refused_at = NULL")
    }

    private class Copy(val keyId: String, val reader: String, val day: Int, val bytes: ByteArray)

    private class Block(val hash: String, val day: Int, val kind: String, val replaces: String, val bytes: ByteArray)

    private class Batch(val copies: List<Copy>, val blocks: List<Block>)

    /** Key copies first, since the server stores them before the blocks of the same batch. */
    private fun nextBatch(db: SQLiteDatabase, nowSeconds: Long): Batch {
        // What the JSON around the items takes.
        var room = maxBodyBytes - 1024L
        // A full server or a clock far off can clear, so those days send the same bytes again once a day.
        val sendable = "(d.refused IS NULL OR (d.refused IN ('${UploadResult.OVER_QUOTA.wire}', " +
            "'${UploadResult.OUT_OF_RANGE.wire}') AND d.refused_at <= ${nowSeconds - SECONDS_PER_DAY}))"
        val copies = db.rawQuery(
            "SELECT c.key_id, c.reader, c.day, c.bytes FROM $KEY_COPIES c JOIN $DAYS d ON d.day = c.day " +
                "WHERE $sendable ORDER BY c.day DESC LIMIT $COPIES_PER_BATCH",
            null
        ).use {
            buildList {
                while (it.moveToNext()) {
                    val bytes = it.getBlob(3)
                    add(Copy(it.getString(0), it.getString(1), it.getInt(2), bytes))
                    room -= sentBytes(bytes)
                }
            }
        }
        val blocks = db.rawQuery(
            "SELECT b.hash, b.day, b.kind, b.replaces, b.bytes FROM $BLOCKS b JOIN $DAYS d ON d.day = b.day " +
                "WHERE b.state = $PENDING AND $sendable ORDER BY b.day DESC LIMIT $BLOCKS_PER_BATCH",
            null
        ).use {
            buildList {
                while (it.moveToNext()) {
                    val bytes = it.getBlob(4)
                    room -= sentBytes(bytes)
                    if (room < 0 && isNotEmpty()) break
                    add(Block(it.getString(0), it.getInt(1), it.getString(2), it.getString(3), bytes))
                }
            }
        }
        return Batch(copies, blocks)
    }

    /** Base64 with its quotes and comma; Android's JSON writes every `/` as `\/`. */
    private fun sentBytes(bytes: ByteArray): Long {
        val text = Base64.getEncoder().encodeToString(bytes)
        return text.length + text.count { it == '/' } + 3L
    }

    /**
     * Applies the server's answers in one transaction. A stored block replaces its blocks here as on the server and
     * makes its day plan again; a refusal holds its day. Returns how many items were stored or held.
     */
    private fun apply(batch: Batch, uploaded: Uploaded, nowSeconds: Long): Int = PASS.withLock {
        dbHelper.requireNotRestoring()
        val db = dbHelper.writableDatabase
        inTransaction(db) {
            var settled = 0
            for ((copy, result) in batch.copies.zip(uploaded.keyCopies)) {
                if (result == UploadResult.STORED || result == UploadResult.ALREADY_STORED) {
                    db.execSQL(
                        "DELETE FROM $KEY_COPIES WHERE key_id = ? AND reader = ?",
                        arrayOf(copy.keyId, copy.reader)
                    )
                } else {
                    hold(db, copy.day, result, nowSeconds)
                }
                settled++
            }
            for ((block, result) in batch.blocks.zip(uploaded.blocks)) {
                when (result) {
                    UploadResult.STORED, UploadResult.ALREADY_STORED -> markStored(db, block)
                    UploadResult.MISSING_KEY_COPY -> {
                        AppLogger.w(TAG, "Day ${block.day}: the block waits for its key")
                        continue
                    }
                    else -> hold(db, block.day, result, nowSeconds)
                }
                settled++
            }
            settled
        }
    }

    private fun markStored(db: SQLiteDatabase, block: Block) {
        db.execSQL("UPDATE $BLOCKS SET state = $STORED, bytes = NULL WHERE hash = ?", arrayOf(block.hash))
        val replaced = block.replaces.split(" ").filter { it.isNotEmpty() }
        if (replaced.isNotEmpty()) {
            db.execSQL(
                "DELETE FROM $BLOCKS WHERE day = ? AND hash IN (${replaced.joinToString { "?" }})",
                arrayOf<Any>(block.day, *replaced.toTypedArray())
            )
        }
        // A day block's key is never used again: later points make a new day block under a new key.
        if (block.kind == BlockHeader.DAY) {
            db.execSQL("UPDATE $DAYS SET key_id = NULL, sealed_key = NULL WHERE day = ?", arrayOf(block.day))
        }
        db.execSQL(
            "UPDATE $DAYS SET dirty = 1, refused = NULL, refused_at = NULL WHERE day = ?",
            arrayOf(block.day)
        )
    }

    private fun hold(db: SQLiteDatabase, day: Int, result: UploadResult, nowSeconds: Long) {
        AppLogger.e(TAG, "Day $day held: the server answered ${result.wire}")
        db.execSQL(
            "UPDATE $DAYS SET refused = ?, refused_at = ? WHERE day = ?",
            arrayOf<Any>(result.wire, nowSeconds, day)
        )
    }

    private fun card(db: SQLiteDatabase): Card? =
        db.rawQuery("SELECT account, device, generation, root, recovery, kem, sign FROM $STATE", null).use {
            if (!it.moveToFirst()) return null
            Card(
                it.getString(0), it.getString(1), it.getInt(2), it.getString(3), it.getString(4), it.getString(5),
                it.getString(6)
            )
        }

    /** Marks the days of every point saved since the last pass, imported or late ones included, as dirty. */
    private fun giveNewPointsTheirDays(db: SQLiteDatabase) {
        val newest = newestPoint()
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
                "INSERT OR IGNORE INTO $DAYS (day, series, upload_base, dirty, over, edits) " +
                    "SELECT ?, ?, MIN(id) - 1, 1, 0, 0 FROM $TABLE_LOCATIONS WHERE timestamp >= ? AND timestamp < ? " +
                    "AND id > (SELECT base_id FROM $STATE)",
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
            "SELECT day, dirty FROM $DAYS WHERE (dirty = 1 OR over = 0) AND refused IS NULL AND day BETWEEN ? AND ? " +
                "ORDER BY day DESC",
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
        val next = DayBlocks.next(dayOver, blocks, points(db, day, row.uploadBase), row.edits > 0)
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
            // An edit made while this pass read the day isn't in the block, so it keeps the day dirty and counted.
            val sealedEdits = if (next?.kind == BlockHeader.DAY) row.edits else 0
            db.execSQL(
                "UPDATE $DAYS SET dirty = edits > ?, over = ?, edits = edits - ? WHERE day = ?",
                arrayOf<Any>(row.edits, if (dayOver) 1 else 0, sealedEdits, day)
            )
            bytes?.size
        }
    }

    private fun dayRow(db: SQLiteDatabase, day: Int): Day =
        db.rawQuery(
            "SELECT series, upload_base, key_id, sealed_key, edits FROM $DAYS WHERE day = ?", arrayOf(day.toString())
        ).use { it.moveToFirst(); Day(it.getString(0), it.getLong(1), it.getString(2), it.getString(3), it.getInt(4)) }

    private fun points(db: SQLiteDatabase, day: Int, uploadBase: Long): List<BlockPoint> = db.rawQuery(
        "SELECT id, timestamp, latitude, longitude, accuracy, altitude, speed, bearing, battery, battery_status, " +
            "time_zone, note FROM $TABLE_LOCATIONS WHERE timestamp >= ? AND timestamp < ? " +
            "AND id > (SELECT base_id FROM $STATE) ORDER BY timestamp, id",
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
