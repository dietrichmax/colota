/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

package com.Colota.sync.colota

import android.database.sqlite.SQLiteDatabase
import com.Colota.data.ColotaTables.DAYS
import com.Colota.data.ColotaTables.KEY_COPIES
import com.Colota.util.AppLogger
import java.time.LocalDate

/**
 * One day key serves every UTC day of its month, so a reader opens 12 keys for a year instead of 365. Each day row
 * keeps the key its blocks are sealed with; a day without one takes the key of another day of its month.
 */
internal class MonthKeys(private val keys: ColotaKeys) {

    companion object {
        private const val TAG = "MonthKeys"

        /** The first day of [day]'s UTC month. */
        fun monthOf(day: Int): LocalDate = LocalDate.ofEpochDay(day.toLong()).withDayOfMonth(1)
    }

    /** A day key with its sealed form, as `colota_days` keeps it. */
    class Kept(val key: DayKey, val sealed: String)

    /** The key for [day]: its own, else one another day of its month holds, or null when none opens. */
    fun find(db: SQLiteDatabase, day: Int): Kept? {
        val month = monthOf(day)
        val first = month.toEpochDay()
        val last = first + month.lengthOfMonth() - 1
        val held = db.rawQuery(
            "SELECT key_id, sealed_key FROM $DAYS WHERE day BETWEEN ? AND ? AND key_id IS NOT NULL " +
                "ORDER BY day = ? DESC, day",
            arrayOf(first.toString(), last.toString(), day.toString())
        ).use { buildList { while (it.moveToNext()) add(it.getString(0) to it.getString(1)) } }
        return held.distinctBy { it.first }.firstNotNullOfOrNull { (id, sealed) ->
            keys.openDayKey(id, sealed)?.let { Kept(DayKey(id, it), sealed) }
        }
    }

    /**
     * Sends the key copies again for the days held because the server had none, as after a delete took the last block
     * that used their key, and frees those days. A key goes again once per pass, in [resent], so a server that keeps
     * refusing its blocks leaves the day held instead of looping. The caller holds the pass lock.
     */
    fun resend(db: SQLiteDatabase, card: Card, phone: PhoneKeys, resent: MutableSet<String>) {
        val held = db.rawQuery(
            "SELECT day, key_id, sealed_key FROM $DAYS WHERE refused = ?",
            arrayOf(UploadResult.MISSING_KEY_COPY.wire)
        ).use { buildList { while (it.moveToNext()) add(Triple(it.getInt(0), it.getString(1), it.getString(2))) } }
        for ((day, id, sealed) in held) {
            var copies = emptyList<ByteArray>()
            if (!waiting(db, id)) {
                if (!resent.add(id)) continue
                val key = keys.openDayKey(id, sealed)
                if (key == null) {
                    AppLogger.e(TAG, "Day $day: the key the server lost no longer opens")
                    continue
                }
                copies = DayBlocks.keyCopies(card, day, DayKey(id, key), phone.sign)
            }
            db.inTransaction {
                for ((reader, copy) in listOf(card.kem, card.recovery).zip(copies)) {
                    ColotaOutbox.insert(db, ColotaOutbox.Copy(id, reader, day, copy))
                }
                db.execSQL("UPDATE $DAYS SET refused = NULL, refused_at = NULL WHERE day = ?", arrayOf(day))
            }
        }
    }

    private fun waiting(db: SQLiteDatabase, id: String): Boolean =
        db.rawQuery("SELECT 1 FROM $KEY_COPIES WHERE key_id = ? LIMIT 1", arrayOf(id)).use { it.moveToFirst() }
}
