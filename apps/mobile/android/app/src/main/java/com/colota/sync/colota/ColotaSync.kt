/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

package com.Colota.sync.colota

import com.Colota.data.ColotaTables.BLOCKS
import com.Colota.data.ColotaTables.DAYS
import com.Colota.data.ColotaTables.HISTORY
import com.Colota.data.ColotaTables.KEY_COPIES
import com.Colota.data.ColotaTables.PURGE
import com.Colota.data.ColotaTables.PURGE_DAYS
import com.Colota.data.ColotaTables.STATE
import com.Colota.data.DatabaseHelper
import com.Colota.data.DatabaseHelper.Companion.TABLE_LOCATIONS
import com.Colota.util.AppLogger
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.runInterruptible
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import java.util.concurrent.locks.ReentrantLock
import kotlin.concurrent.withLock

/**
 * Seals this phone's points into Colota Server blocks and keeps each block and key copy until the server holds it.
 * Saving a block with its new key copies and its day is one transaction, so a crash keeps all or none. A day the
 * server refuses is held with the result and seals and sends nothing until it is released.
 */
class ColotaSync(
    private val dbHelper: DatabaseHelper,
    private val keys: ColotaKeys,
    maxPendingBytes: Int = DaySealer.MAX_PENDING_BYTES,
    maxBodyBytes: Int = ColotaOutbox.MAX_BODY_BYTES
) {

    private val sealer = DaySealer(keys, maxPendingBytes)
    private val outbox = ColotaOutbox(maxBodyBytes)
    private val purger = TrashPurge(dbHelper, keys, PASS)

    companion object {
        private const val TAG = "ColotaSync"
        // Every instance shares one database, and a pass reads a day before it writes it.
        private val PASS = ReentrantLock()
        // Two passes sending at once would upload the same batch twice and apply late answers over newer ones.
        private val SENDING = Mutex()

        /**
         * Returns once no pass holds either lock, so none writes into a database being replaced or applies old answers
         * to the restored one; with the restore flag set, the next one throws before touching the database.
         */
        suspend fun awaitIdle() = SENDING.withLock { runInterruptible { PASS.lockInterruptibly(); PASS.unlock() } }
    }

    /** Starts the sync state for [card], signed as [cardBytes], with this phone's keys. Throws if one exists. */
    fun start(card: Card, cardBytes: ByteArray) {
        PASS.withLock {
            dbHelper.requireNotRestoring()
            ColotaState.insert(dbHelper.writableDatabase, card, cardBytes, baseId = 0)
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
            ColotaState.insertSwitch(dbHelper.writableDatabase, card, cardBytes, floor.newestPoint)
        }
    }

    /** The card of a phone switch that the server hasn't confirmed, signed as the bytes beside it. */
    fun pendingSwitch(): Pair<Card, ByteArray>? {
        val db = dbHelper.readableDatabase
        val bytes = ColotaState.unregistered(db, switch = true) ?: return null
        return ColotaState.card(db)!! to bytes
    }

    /** The card of this phone's account once the server took it, null before. */
    fun registeredCard(): Card? = ColotaState.card(dbHelper.readableDatabase, registered = true)

    /** The server took the card signed as [cardBytes], by registering it or with a phone switch, so syncing starts. */
    fun registered(cardBytes: ByteArray) = PASS.withLock {
        dbHelper.requireNotRestoring()
        ColotaState.markRegistered(dbHelper.writableDatabase, cardBytes)
    }

    /**
     * Seals the next block of each day that has new points, blocks to combine or is over, newest day first, until
     * the pending bytes reach the limit. Returns how many blocks it sealed. Throws on a Keystore failure; retry later.
     */
    fun seal(nowSeconds: Long, resent: MutableSet<String> = mutableSetOf()): Int {
        PASS.withLock {
            dbHelper.requireNotRestoring()
            val db = dbHelper.writableDatabase
            val card = ColotaState.card(db) ?: return 0
            val phone = keys.phone() ?: return 0
            if (!phone.owns(card)) {
                AppLogger.w(TAG, "The sync state belongs to other keys, nothing sealed")
                return 0
            }
            NewPointDays.mark(db, newestPoint())
            return sealer.seal(db, card, phone, nowSeconds, resent)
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
    fun started(): Boolean = ColotaState.started(dbHelper.readableDatabase)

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
            val bytes = ColotaState.unregistered(db, switch = false) ?: return@withContext null
            // A card restored from another phone would make this token its phone, without the keys to sign for it.
            val phone = keys.phone()
            if (phone == null || !phone.owns(ColotaState.card(db)!!)) {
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
        val resent = mutableSetOf<String>()
        while (true) {
            val nowSeconds = now()
            val batch = withContext(Dispatchers.IO) {
                seal(nowSeconds, resent)
                outbox.next(dbHelper.readableDatabase, nowSeconds)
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

    /**
     * Replaces the key copies waiting for the pending switch to [card] with [copies], so a takeover that drew new
     * keys sends none signed with the old ones. They go out once the switch is registered.
     */
    internal fun keepSwitchCopies(card: Card, copies: List<ColotaOutbox.Copy>) = PASS.withLock {
        dbHelper.requireNotRestoring()
        check(pendingSwitch()?.first == card) { "No pending switch to this card" }
        val db = dbHelper.writableDatabase
        db.inTransaction {
            db.execSQL("DELETE FROM $KEY_COPIES")
            for (copy in copies) ColotaOutbox.insert(db, copy)
        }
    }

    /** Keeps the points of [day] from the account's history on this phone, never to be sent. */
    fun takeHistory(day: Int, points: List<BlockPoint>, nowSeconds: Long) = PASS.withLock {
        dbHelper.requireNotRestoring()
        HistoryRows.take(dbHelper.writableDatabase, day, points, nowSeconds)
    }

    /** Lets every held day send and seal again, for a sync the user asked for. */
    fun release() = PASS.withLock {
        dbHelper.requireNotRestoring()
        dbHelper.writableDatabase.execSQL("UPDATE $DAYS SET refused = NULL, refused_at = NULL")
    }

    /**
     * Drops the sync state and everything still to be sent, for a phone that unpairs. Trashed points come back, since
     * no server is left to restore or delete them, and a purge under way stops.
     */
    fun forget() = PASS.withLock {
        dbHelper.requireNotRestoring()
        val db = dbHelper.writableDatabase
        db.inTransaction {
            TrashedPoints.restoreAll(db)
            for (table in listOf(KEY_COPIES, BLOCKS, DAYS, STATE, HISTORY, PURGE, PURGE_DAYS)) {
                db.execSQL("DELETE FROM $table")
            }
        }
    }

    /**
     * Hides the points of the account's [trash] on this phone and brings back those of entries it no longer lists.
     * Returns how many points moved. Does nothing without a sync state.
     */
    fun applyTrash(trash: List<TrashEntry>): Int = PASS.withLock {
        dbHelper.requireNotRestoring()
        val db = dbHelper.writableDatabase
        if (!ColotaState.started(db)) return@withLock 0
        db.inTransaction { TrashedPoints.apply(db, trash) }
    }

    /**
     * Deletes the due entries of [trash] for good, one step or more of one entry per call (see [TrashPurge]); never
     * beside a sync, whose uploads would race the deletes. Does nothing while a phone switch is pending.
     */
    suspend fun purge(
        api: ColotaApi,
        trash: List<TrashEntry>,
        now: () -> Long = { System.currentTimeMillis() / 1000 }
    ): Answer<Unit> = SENDING.withLock {
        withContext(Dispatchers.IO) { if (pendingSwitch() != null) Answer.Ok(Unit) else purger.run(api, trash, now) }
    }

    /**
     * Keeps why the last pass stopped, or that it went through, beside the sync state; a pass that went through on a
     * state of other keys sent nothing. Writes nothing once the phone unpaired.
     */
    fun recordOutcome(answer: Answer<Unit>) = PASS.withLock {
        dbHelper.requireNotRestoring()
        val db = dbHelper.writableDatabase
        val card = ColotaState.card(db) ?: return@withLock
        val (failure, status) = when (answer) {
            is Answer.Ok -> (if (keys.phone()?.owns(card) == true) null else ColotaStatus.OTHER_KEYS) to null
            is Answer.Refused -> ColotaStatus.REFUSED to answer.status
            is Answer.Retry -> ColotaStatus.RETRY to answer.status
            is Answer.RateLimited -> ColotaStatus.RATE_LIMITED to null
        }
        ColotaState.recordFailure(db, failure, status)
    }

    /** How sync stands, null without a sync state and while a takeover waits for its switch, which sends nothing. */
    fun status(): ColotaStatus? = if (pendingSwitch() != null) null else ColotaStatus.read(dbHelper.readableDatabase)

    private fun apply(batch: ColotaOutbox.Batch, uploaded: Uploaded, nowSeconds: Long): Int = PASS.withLock {
        dbHelper.requireNotRestoring()
        val db = dbHelper.writableDatabase
        db.inTransaction {
            val stored = uploaded.blocks.any { it == UploadResult.STORED || it == UploadResult.ALREADY_STORED }
            if (stored) ColotaState.markUploaded(db, nowSeconds)
            outbox.apply(db, batch, uploaded, nowSeconds)
        }
    }
}
