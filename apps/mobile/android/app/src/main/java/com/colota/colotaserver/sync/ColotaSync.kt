/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

package com.Colota.colotaserver.sync

import com.Colota.colotaserver.Answer
import com.Colota.colotaserver.ColotaApi
import com.Colota.colotaserver.StoredDay
import com.Colota.colotaserver.StoredTrash
import com.Colota.colotaserver.UploadResult
import com.Colota.colotaserver.blocks.DaySealer
import com.Colota.colotaserver.blocks.NewPointDays
import com.Colota.colotaserver.blocks.PointRows
import com.Colota.colotaserver.format.BlockPoint
import com.Colota.colotaserver.keys.ColotaKeys
import com.Colota.colotaserver.takeover.HistoryCheck
import com.Colota.colotaserver.takeover.HistoryMismatch
import com.Colota.colotaserver.takeover.HistoryRows
import com.Colota.colotaserver.trash.TrashEntry
import com.Colota.colotaserver.trash.TrashPurge
import com.Colota.colotaserver.trash.TrashedPoints
import com.Colota.data.ColotaTables.BLOCKS
import com.Colota.data.ColotaTables.DAYS
import com.Colota.data.ColotaTables.HISTORY
import com.Colota.data.ColotaTables.PLACES
import com.Colota.data.ColotaTables.PURGE
import com.Colota.data.ColotaTables.PURGE_DAYS
import com.Colota.data.ColotaTables.STATE
import com.Colota.data.DatabaseHelper
import com.Colota.data.inTransaction
import com.Colota.util.AppLogger
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.runInterruptible
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import java.util.concurrent.locks.ReentrantLock
import kotlin.concurrent.withLock

/**
 * Seals this phone's points into Colota Server blocks and keeps each block until the server holds it. Saving a block
 * with its day is one transaction, so a crash keeps both or neither. A day the server refuses is held with the result
 * and seals and sends nothing until it is released, but a full server and a wrong clock are tried again once a day.
 * [onRegistered] runs as soon as a sync registered the phone ID, since the uploads after it can take long.
 */
class ColotaSync(
    private val dbHelper: DatabaseHelper,
    private val keys: ColotaKeys,
    maxPendingBytes: Int = DaySealer.MAX_PENDING_BYTES,
    maxBodyBytes: Int = ColotaOutbox.MAX_BODY_BYTES,
    private val onRegistered: () -> Unit = {}
) {

    private val sealer = DaySealer(maxPendingBytes)
    private val outbox = ColotaOutbox(maxBodyBytes)
    private val purger = TrashPurge(dbHelper, PASS)
    private val reconcile = ColotaReconcile(dbHelper, PASS)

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

    /** Starts the sync state for an account made on this phone. Throws if one exists. */
    fun start(account: String, device: String, keyCheck: ByteArray) {
        PASS.withLock {
            dbHelper.requireNotRestoring()
            ColotaState.insert(dbHelper.writableDatabase, account, device, keyCheck, ColotaState.MADE_HERE, baseId = 0)
        }
    }

    /**
     * Starts the sync state for a takeover of [account] with the new phone ID [device], replacing one whose switch
     * never went through. Nothing is sealed or sent until the switch is [registered] and the history read. Points at
     * or below [floor] are never sent, as the account's history is the server's; a takeover that replaces an
     * unconfirmed one keeps its floor. Throws if an account exists or a restore replaced the database since [floor]
     * was read.
     */
    fun startTakeover(account: String, device: String, keyCheck: ByteArray, floor: Floor) {
        PASS.withLock {
            dbHelper.requireNotRestoring()
            // Restored points above the floor would go to the account.
            check(floor.database == DatabaseHelper.replacements) { "The database was replaced during the takeover" }
            ColotaState.insertTakeover(dbHelper.writableDatabase, account, device, keyCheck, floor.newestPoint)
        }
    }

    /** The account this phone seals for, with the phone ID it registers or switches with. */
    fun account(): SyncAccount? = ColotaState.account(dbHelper.readableDatabase)

    /** The server took the phone ID [device], by registering it or with a phone switch. */
    fun registered(device: String) = PASS.withLock {
        dbHelper.requireNotRestoring()
        ColotaState.markRegistered(dbHelper.writableDatabase, device)
    }

    /**
     * Seals the next block of each day that has new points, blocks to combine or is over, newest day first, until
     * the pending bytes reach the limit. Returns how many blocks it sealed. Throws on a Keystore failure; retry later.
     */
    fun seal(nowSeconds: Long): Int {
        PASS.withLock {
            dbHelper.requireNotRestoring()
            val db = dbHelper.writableDatabase
            // Until its switch goes through, a takeover may still change the phone ID its blocks carry.
            val account = ColotaState.account(db)?.takeIf { !it.switchPending } ?: return 0
            val blockKey = blockKey(account) ?: return 0
            NewPointDays.mark(db, PointRows.newestId(db))
            outbox.resealOutOfRange(db, blockKey, nowSeconds)
            return sealer.seal(db, account, blockKey, nowSeconds)
        }
    }

    /** The block key of [account]'s seed, null when this phone holds another seed's, as after a restore. */
    private fun blockKey(account: SyncAccount): ByteArray? = keys.blockKey(account.keyCheck).also {
        if (it == null) AppLogger.w(TAG, "The sync state belongs to other keys")
    }

    /** The newest point when a takeover begins, and which database it was read from. */
    data class Floor(val newestPoint: Long, val database: Int)

    fun floor(): Floor {
        val database = DatabaseHelper.replacements
        return Floor(PointRows.newestId(dbHelper.readableDatabase), database)
    }

    /** Whether this phone has a sync state, so creating another account would replace the seed of this one. */
    fun started(): Boolean = ColotaState.started(dbHelper.readableDatabase)

    /**
     * Registers the phone ID if the server hasn't taken it yet, compares the days with the server's after it restored
     * a backup ([ColotaReconcile]), then seals and sends the blocks of every day that isn't held, the same bytes until
     * the server answers for them, until nothing is left, and after a phone switch reads the account's history onto
     * the phone. The phone's own points go up whether the history reads or checks out or not, so one block that
     * doesn't check out can't stop the backup. Answers Ok, or the first other answer as [ColotaApi] gives it; throws
     * [HistoryMismatch] once the uploads are done.
     */
    suspend fun sync(api: ColotaApi, now: () -> Long = { System.currentTimeMillis() / 1000 }): Answer<Unit> =
        SENDING.withLock {
            val account = withContext(Dispatchers.IO) { account() } ?: return@withLock Answer.Ok(Unit)
            if (account.switchPending) {
                AppLogger.w(TAG, "The phone switch isn't finished, nothing sent")
                return@withLock Answer.Ok(Unit)
            }
            if (!account.registered) register(api, account).let { if (it !is Answer.Ok) return@withLock it }
            var mismatch: HistoryMismatch? = null
            if (account.takeover != ColotaState.TAKING_OVER) {
                val compared = try {
                    compare(api, account)
                } catch (e: HistoryMismatch) {
                    mismatch = e
                    Answer.Ok(Unit)
                }
                if (compared !is Answer.Ok) return@withLock compared
            }
            val sent = rounds(api, now)
            mismatch?.let { throw it }
            if (account.takeover != ColotaState.TAKING_OVER) return@withLock sent
            val read = readHistory(api, account, now)
            if (sent is Answer.Ok) read else sent
        }

    /** [ColotaReconcile] under the account's block key, nothing without it, as after a restore from another phone. */
    private suspend fun compare(api: ColotaApi, account: SyncAccount): Answer<Unit> =
        withContext(Dispatchers.IO) {
            val blockKey = blockKey(account) ?: return@withContext Answer.Ok(Unit)
            reconcile.run(api, account, blockKey)
        }

    /** Reads the history after a switch, for a takeover whose read didn't finish. */
    suspend fun finishTakeover(api: ColotaApi, now: () -> Long = { System.currentTimeMillis() / 1000 }): Answer<Unit> =
        SENDING.withLock {
            val account = withContext(Dispatchers.IO) { account() }
            if (account == null || account.takeover != ColotaState.TAKING_OVER || !account.registered) {
                return@withLock Answer.Ok(Unit)
            }
            readHistory(api, account, now)
        }

    /** The server refuses uploads from a phone ID it doesn't know, so registering goes first, with the same body. */
    private suspend fun register(api: ColotaApi, account: SyncAccount): Answer<Unit> {
        // A state restored from another phone would make this token its phone, without the key to seal for it.
        if (withContext(Dispatchers.IO) { blockKey(account) } == null) return Answer.Ok(Unit)
        val answer = api.register(account.account, account.device, account.keyCheck)
        if (answer is Answer.Ok) {
            withContext(Dispatchers.IO) { registered(account.device) }
            onRegistered()
        }
        return answer
    }

    /**
     * Reads every day of the account with blocks onto the phone, checked against the block key, never to be sent, but
     * this phone's own blocks. The old phone can't upload since the switch, so nothing else changes under the read; a
     * read that stops goes on from the last day it took points of, which it reads again, since it takes a day block by
     * block and skips points it holds.
     */
    private suspend fun readHistory(api: ColotaApi, account: SyncAccount, now: () -> Long): Answer<Unit> =
        withContext(Dispatchers.IO) {
            val blockKey = blockKey(account) ?: return@withContext Answer.Ok(Unit)
            val info = when (val answer = api.account()) {
                is Answer.Ok -> answer.value
                is Answer.Refused -> return@withContext answer
                is Answer.RateLimited -> return@withContext answer
                is Answer.Retry -> return@withContext answer
            }
            if (info.account != account.account || !info.keyCheck.contentEquals(account.keyCheck)) {
                throw HistoryMismatch("The server names another account or seed")
            }
            val check = HistoryCheck(account.account, blockKey)
            val last = info.lastDay
            val first = info.firstDay?.let { maxOf(it, HistoryRows.lastDay(dbHelper.readableDatabase) ?: it) }
            if (first != null && last != null && first <= last) {
                val answer = api.eachDay(first, last) { day ->
                    val others = StoredDay(day.day, day.inventory.filter { it.device != account.device })
                    check.day(others) { takeHistory(account.account, day.day, it, now()) }
                }
                if (answer !is Answer.Ok) return@withContext answer
            }
            PASS.withLock {
                dbHelper.requireNotRestoring()
                ColotaState.markTakenOver(dbHelper.writableDatabase)
            }
            Answer.Ok(Unit)
        }

    private suspend fun rounds(api: ColotaApi, now: () -> Long): Answer<Unit> {
        while (true) {
            val nowSeconds = now()
            val batch = withContext(Dispatchers.IO) {
                seal(nowSeconds)
                outbox.next(dbHelper.readableDatabase, nowSeconds)
            }
            if (batch.isEmpty()) return Answer.Ok(Unit)
            val results = when (val answer = api.upload(batch.map { it.bytes })) {
                is Answer.Ok -> answer.value
                is Answer.Refused -> return answer
                is Answer.RateLimited -> return answer
                is Answer.Retry -> return answer
            }
            withContext(Dispatchers.IO) { apply(batch, results, nowSeconds) }
        }
    }

    /** Keeps the points of [day] from [account]'s history on this phone, never to be sent, unless it unpaired. */
    private fun takeHistory(account: String, day: Int, points: List<BlockPoint>, nowSeconds: Long) = PASS.withLock {
        dbHelper.requireNotRestoring()
        val db = dbHelper.writableDatabase
        val state = ColotaState.account(db)
        if (state?.account == account && state.takeover == ColotaState.TAKING_OVER) {
            HistoryRows.take(db, day, points, nowSeconds)
        }
    }

    /** Lets every held day send and seal again, for a sync the user asked for. */
    fun release() = PASS.withLock {
        dbHelper.requireNotRestoring()
        outbox.release(dbHelper.writableDatabase)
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
            for (table in listOf(BLOCKS, DAYS, STATE, HISTORY, PURGE, PURGE_DAYS, PLACES)) {
                db.execSQL("DELETE FROM $table")
            }
        }
    }

    /**
     * Hides the points of the account's [trash] on this phone and brings back those of entries it no longer lists.
     * Returns how many points moved. Does nothing without a sync state or its block key.
     */
    fun applyTrash(trash: List<StoredTrash>): Int = PASS.withLock {
        dbHelper.requireNotRestoring()
        val blockKey = account()?.let(::blockKey) ?: return@withLock 0
        val db = dbHelper.writableDatabase
        val entries = trash.mapNotNull { TrashEntry.open(it, blockKey) }
        db.inTransaction { TrashedPoints.apply(db, trash.map { it.id }.toSet(), entries) }
    }

    /**
     * Deletes the due entries of [trash] for good, one step or more of one entry per call (see [TrashPurge]); never
     * beside a sync, whose uploads would race the deletes. Does nothing until this phone seals for the account.
     */
    suspend fun purge(
        api: ColotaApi,
        trash: List<StoredTrash>,
        now: () -> Long = { System.currentTimeMillis() / 1000 }
    ): Answer<Unit> = SENDING.withLock {
        withContext(Dispatchers.IO) {
            val account = account()?.takeIf { it.ready } ?: return@withContext Answer.Ok(Unit)
            val blockKey = blockKey(account) ?: return@withContext Answer.Ok(Unit)
            purger.run(api, account, blockKey, trash, now)
        }
    }

    /**
     * Keeps why the last pass stopped, or that it went through, beside the sync state; a pass that went through on a
     * state of other keys sent nothing, and [historyMismatch] says the server's history didn't check out. Writes nothing
     * once the phone unpaired.
     */
    fun recordOutcome(answer: Answer<Unit>, historyMismatch: Boolean = false) = PASS.withLock {
        dbHelper.requireNotRestoring()
        val db = dbHelper.writableDatabase
        val account = ColotaState.account(db) ?: return@withLock
        val (failure, status) = if (historyMismatch) ColotaStatus.HISTORY to null else when (answer) {
            is Answer.Ok -> (if (keys.blockKey(account.keyCheck) != null) null else ColotaStatus.OTHER_KEYS) to null
            is Answer.Refused -> ColotaStatus.REFUSED to answer.status
            is Answer.Retry -> ColotaStatus.RETRY to answer.status
            is Answer.RateLimited -> ColotaStatus.RATE_LIMITED to null
        }
        ColotaState.recordFailure(db, failure, status)
    }

    /** How sync stands, null without a sync state and while a takeover waits for its switch, which sends nothing. */
    fun status(): ColotaStatus? =
        if (account()?.switchPending == true) null else ColotaStatus.read(dbHelper.readableDatabase)

    private fun apply(batch: List<ColotaOutbox.Block>, results: List<UploadResult>, nowSeconds: Long) = PASS.withLock {
        dbHelper.requireNotRestoring()
        val db = dbHelper.writableDatabase
        db.inTransaction {
            if (results.any { it == UploadResult.STORED || it == UploadResult.ALREADY_STORED }) {
                ColotaState.markUploaded(db, nowSeconds)
            }
            outbox.apply(db, batch, results, nowSeconds)
        }
    }
}
