/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

package com.Colota.sync.colota

import android.database.sqlite.SQLiteDatabase
import com.Colota.data.ColotaTables.DAYS
import com.Colota.data.ColotaTables.STATE

/**
 * How Colota Server sync stands. [uploadedAt] is when the server last stored a block, in Unix seconds. [failure] says
 * why the last pass stopped, null after one that went through: [REFUSED] or [RETRY] with the [httpStatus] (0 without an
 * answer), [RATE_LIMITED] or [OTHER_KEYS] (the sync state belongs to other keys, so the pass sent nothing). [held]
 * counts the days each upload result holds. [registered] says whether the server took the card. [wrappedAt] is when the
 * phone last stored the recovery key wrapped with the password, so the browser reads with it.
 */
class ColotaStatus(
    val uploadedAt: Long?,
    val failure: String?,
    val httpStatus: Int?,
    val held: Map<String, Int>,
    val registered: Boolean,
    val wrappedAt: Long?
) {

    companion object {
        const val REFUSED = "refused"
        const val RETRY = "retry"
        const val RATE_LIMITED = "rate_limited"
        const val OTHER_KEYS = "other_keys"

        internal fun read(db: SQLiteDatabase): ColotaStatus? {
            val held = db.rawQuery("SELECT refused, COUNT(*) FROM $DAYS WHERE refused IS NOT NULL GROUP BY refused", null)
                .use { buildMap { while (it.moveToNext()) put(it.getString(0), it.getInt(1)) } }
            return db.rawQuery("SELECT uploaded_at, failure, failure_status, registered, wrapped_at FROM $STATE", null).use {
                if (!it.moveToFirst()) return null
                ColotaStatus(
                    if (it.isNull(0)) null else it.getLong(0),
                    if (it.isNull(1)) null else it.getString(1),
                    if (it.isNull(2)) null else it.getInt(2),
                    held,
                    it.getInt(3) == 1,
                    if (it.isNull(4)) null else it.getLong(4)
                )
            }
        }
    }
}
