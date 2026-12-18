/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

package com.Colota.colotaserver.format

import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject
import kotlin.math.abs

/** One entry of the account's trip edits, in Unix seconds; [action] is 0 merge, 1 split or [TripEditList.RULE]. */
data class ListEdit(val before: Long, val after: Long, val action: Int, val at: Long)

/**
 * The account's trip edits as FORMATS.md has them, read as `packages/shared/src/tripEdits.ts` reads them. A write keeps
 * every entry and field this reader skips, so nothing a newer writer added is lost.
 */
class TripEditList private constructor(private val fields: JSONObject, private val entries: JSONArray) {

    val edits: List<ListEdit> = latest(entries)

    /** The list with [changed] in place of the valid entries at their boundaries. */
    fun with(changed: List<ListEdit>): TripEditList {
        val boundaries = changed.map { it.before to it.after }.toSet()
        val kept = JSONArray()
        for (i in 0 until entries.length()) {
            val entry = entries.opt(i)
            val edit = editOf(entry)
            if (edit == null || (edit.before to edit.after) !in boundaries) kept.put(entry)
        }
        for (edit in changed) {
            kept.put(
                JSONObject().put("before", edit.before).put("after", edit.after).put("action", edit.action)
                    .put("at", edit.at)
            )
        }
        return TripEditList(JSONObject(fields.toString()).put("edits", kept), kept)
    }

    fun text(): String = fields.toString()

    companion object {
        /** No edit at the boundary: the trip rule decides, as before the first edit. */
        const val RULE = 2

        private const val YEAR_2000 = 946_684_800L
        private const val MAX_SAFE = (1L shl 53) - 1

        /** The list in [text], empty for none, or null when it isn't one, which nothing may then write over. */
        fun of(text: String?): TripEditList? {
            if (text == null) return of("""{"edits":[]}""")
            return try {
                val fields = JSONObject(text)
                TripEditList(fields, fields.optJSONArray("edits") ?: return null)
            } catch (e: JSONException) {
                null
            }
        }

        /** A whole number as JavaScript holds one exactly, from [min] on; JSON may write it as 1.0 or 1e3. */
        private fun whole(value: Any?, min: Long): Long? {
            val number = when (value) {
                is Int, is Long -> (value as Number).toLong()
                is Number -> value.toDouble().takeIf { it % 1.0 == 0.0 && abs(it) <= MAX_SAFE }?.toLong() ?: return null
                else -> return null
            }
            return number.takeIf { it in min..MAX_SAFE }
        }

        private fun editOf(entry: Any?): ListEdit? {
            if (entry !is JSONObject) return null
            val before = whole(entry.opt("before"), YEAR_2000) ?: return null
            val after = whole(entry.opt("after"), before + 1) ?: return null
            val action = whole(entry.opt("action"), 0)?.takeIf { it <= RULE } ?: return null
            val at = whole(entry.opt("at"), YEAR_2000) ?: return null
            return ListEdit(before, after, action.toInt(), at)
        }

        /** Each boundary's latest entry by `at`, and of two at the same second the later in the list. */
        private fun latest(entries: JSONArray): List<ListEdit> {
            val byBoundary = LinkedHashMap<Pair<Long, Long>, ListEdit>()
            for (i in 0 until entries.length()) {
                val edit = editOf(entries.opt(i)) ?: continue
                val key = edit.before to edit.after
                if (edit.at >= (byBoundary[key]?.at ?: 0)) byBoundary[key] = edit
            }
            return byBoundary.values.toList()
        }
    }
}
