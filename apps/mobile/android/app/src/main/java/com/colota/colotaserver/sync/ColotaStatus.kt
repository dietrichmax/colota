/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

package com.Colota.colotaserver.sync

import android.database.sqlite.SQLiteDatabase
import com.Colota.data.ColotaTables.DAYS
import com.Colota.data.ColotaTables.STATE

/**
 * How Colota Server sync stands. [uploadedAt] is when the server last stored a block, in Unix seconds. [failure] says
 * why the last pass stopped, null after one that went through: [REFUSED] or [RETRY] with the [httpStatus] (0 without an
 * answer), [RATE_LIMITED], [OTHER_KEYS] (the sync state belongs to other keys, so the pass sent nothing) or [HISTORY]
 * (a block of the account's history didn't check out, so the phone couldn't read all of it). [held] counts the days
 * each upload result holds.
 */
class ColotaStatus(val uploadedAt: Long?, val failure: String?, val httpStatus: Int?, val held: Map<String, Int>) {

    companion object {
        const val REFUSED = "refused"
        const val RETRY = "retry"
        const val RATE_LIMITED = "rate_limited"
        const val OTHER_KEYS = "other_keys"
        const val HISTORY = "history"

        internal fun read(db: SQLiteDatabase): ColotaStatus? {
            val held = db.rawQuery("SELECT refused, COUNT(*) FROM $DAYS WHERE refused IS NOT NULL GROUP BY refused", null)
                .use { buildMap { while (it.moveToNext()) put(it.getString(0), it.getInt(1)) } }
            return db.rawQuery("SELECT uploaded_at, failure, failure_status FROM $STATE", null).use {
                if (!it.moveToFirst()) return null
                ColotaStatus(
                    if (it.isNull(0)) null else it.getLong(0),
                    if (it.isNull(1)) null else it.getString(1),
                    if (it.isNull(2)) null else it.getInt(2),
                    held
                )
            }
        }
    }
}
