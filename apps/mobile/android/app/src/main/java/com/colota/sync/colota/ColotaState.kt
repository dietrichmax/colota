/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

package com.Colota.sync.colota

import android.content.ContentValues
import android.database.sqlite.SQLiteDatabase
import com.Colota.data.ColotaTables.STATE

/** The one row of the sync state: the card it belongs to, its signed bytes and whether the server took it. */
internal object ColotaState {

    // Only the switch registers a later card, so until then it is a switch that hasn't gone through.
    private const val PENDING_SWITCH = "registered = 0 AND generation > 1"

    fun started(db: SQLiteDatabase): Boolean = db.rawQuery("SELECT 1 FROM $STATE", null).use { it.moveToFirst() }

    fun card(db: SQLiteDatabase, registered: Boolean = false): Card? {
        val where = if (registered) " WHERE registered = 1" else ""
        return db.rawQuery("SELECT account, device, generation, root, recovery, kem, sign FROM $STATE$where", null).use {
            if (!it.moveToFirst()) return null
            Card(
                it.getString(0), it.getString(1), it.getInt(2), it.getString(3), it.getString(4), it.getString(5),
                it.getString(6)
            )
        }
    }

    /** The signed bytes of a first card or, with [switch], of a phone switch's card, while the server hasn't it. */
    fun unregistered(db: SQLiteDatabase, switch: Boolean): ByteArray? {
        val which = if (switch) PENDING_SWITCH else "registered = 0 AND generation = 1"
        return db.rawQuery("SELECT card_bytes FROM $STATE WHERE $which", null)
            .use { if (it.moveToFirst()) it.getBlob(0) else null }
    }

    fun insert(db: SQLiteDatabase, card: Card, cardBytes: ByteArray, baseId: Long) {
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
        db.insertOrThrow(STATE, null, values)
    }

    /** Replaces a switch that never went through with [card], keeping its `base_id`, else starting at [floor]. */
    fun insertSwitch(db: SQLiteDatabase, card: Card, cardBytes: ByteArray, floor: Long) = db.inTransaction {
        val baseId = db.rawQuery(
            "SELECT COALESCE((SELECT base_id FROM $STATE WHERE $PENDING_SWITCH), ?)", arrayOf(floor.toString())
        ).use { it.moveToFirst(); it.getLong(0) }
        db.delete(STATE, PENDING_SWITCH, null)
        insert(db, card, cardBytes, baseId)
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

    /** When the phone last stored the recovery key of [account] wrapped with the password, for the browser. */
    fun markWrapped(db: SQLiteDatabase, account: String, nowSeconds: Long) {
        db.update(STATE, ContentValues().apply { put("wrapped_at", nowSeconds) }, "account = ?", arrayOf(account))
    }

    fun markRegistered(db: SQLiteDatabase, cardBytes: ByteArray) {
        val update = db.compileStatement("UPDATE $STATE SET registered = 1 WHERE card_bytes = ?")
        update.bindBlob(1, cardBytes)
        check(update.executeUpdateDelete() == 1) { "The sync state holds another card" }
    }
}
