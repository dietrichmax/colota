/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

package com.Colota.colotaserver.sync

import android.content.ContentValues
import android.database.sqlite.SQLiteDatabase
import com.Colota.data.ColotaTables.STATE
import com.Colota.data.inTransaction
import java.util.Base64

/**
 * What this phone's blocks carry: the account and phone ID, in base64, and the key check of the seed whose block key
 * seals them. [registered] says the server took the phone ID, [takeover] where a takeover stands.
 */
class SyncAccount(
    val account: String,
    val device: String,
    val keyCheck: ByteArray,
    val registered: Boolean,
    val takeover: Int
) {
    /** The server took the phone ID and no takeover is reading the history, so a trash purge may run. */
    val ready get() = registered && takeover != ColotaState.TAKING_OVER

    /** A takeover that kept its phone ID but whose switch hasn't gone through. */
    val switchPending get() = !registered && takeover == ColotaState.TAKING_OVER
}

/** The one row of the sync state. */
internal object ColotaState {

    const val MADE_HERE = 0
    const val TAKING_OVER = 1
    const val TAKEN_OVER = 2

    fun started(db: SQLiteDatabase): Boolean = db.rawQuery("SELECT 1 FROM $STATE", null).use { it.moveToFirst() }

    fun account(db: SQLiteDatabase): SyncAccount? =
        db.rawQuery("SELECT account, device, key_check, registered, takeover FROM $STATE", null).use {
            if (!it.moveToFirst()) return null
            SyncAccount(
                it.getString(0), it.getString(1), Base64.getDecoder().decode(it.getString(2)), it.getInt(3) == 1,
                it.getInt(4)
            )
        }

    fun insert(db: SQLiteDatabase, account: String, device: String, keyCheck: ByteArray, takeover: Int, baseId: Long) {
        val values = ContentValues().apply {
            put("id", 1)
            put("account", account)
            put("device", device)
            put("key_check", Base64.getEncoder().encodeToString(keyCheck))
            put("registered", 0)
            put("takeover", takeover)
            put("seen_id", baseId)
            put("base_id", baseId)
        }
        db.insertOrThrow(STATE, null, values)
    }

    /**
     * Starts a takeover of [account] with the new phone ID [device], replacing one whose switch never went through and
     * keeping its `base_id`, else starting at [floor].
     */
    fun insertTakeover(db: SQLiteDatabase, account: String, device: String, keyCheck: ByteArray, floor: Long) =
        db.inTransaction {
            val pending = "registered = 0 AND takeover = $TAKING_OVER"
            val baseId = db.rawQuery(
                "SELECT COALESCE((SELECT base_id FROM $STATE WHERE $pending), ?)", arrayOf(floor.toString())
            ).use { it.moveToFirst(); it.getLong(0) }
            db.delete(STATE, pending, null)
            insert(db, account, device, keyCheck, TAKING_OVER, baseId)
        }

    /** Why the last pass stopped and the HTTP status it was answered with, or nulls after one that went through. */
    fun recordFailure(db: SQLiteDatabase, failure: String?, status: Int?) {
        val values = ContentValues().apply {
            put("failure", failure)
            put("failure_status", status)
        }
        db.update(STATE, values, null, null)
    }

    fun markUploaded(db: SQLiteDatabase, nowSeconds: Long) {
        db.update(STATE, ContentValues().apply { put("uploaded_at", nowSeconds) }, null, null)
    }

    /** The server took the phone ID [device]. */
    fun markRegistered(db: SQLiteDatabase, device: String) {
        val values = ContentValues().apply { put("registered", 1) }
        check(db.update(STATE, values, "device = ?", arrayOf(device)) == 1) { "The sync state holds another phone ID" }
    }

    /** The server's restore ID the phone's blocks were last compared under, null before the first compare. */
    fun restoreId(db: SQLiteDatabase): String? =
        db.rawQuery("SELECT restore_id FROM $STATE", null).use { if (it.moveToFirst()) it.getString(0) else null }

    fun keepRestoreId(db: SQLiteDatabase, restoreId: String) {
        db.update(STATE, ContentValues().apply { put("restore_id", restoreId) }, null, null)
    }

    fun markTakenOver(db: SQLiteDatabase) {
        db.update(STATE, ContentValues().apply { put("takeover", TAKEN_OVER) }, "takeover = $TAKING_OVER", null)
    }
}
