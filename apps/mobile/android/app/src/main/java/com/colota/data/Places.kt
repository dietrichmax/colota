/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

package com.Colota.data

import java.security.SecureRandom
import java.util.Base64

const val TABLE_PLACES = "places"

/** The named places as one row holding the list's JSON (FORMATS.md, Places), which JS reads and changes. */
internal const val CREATE_PLACES_TABLE =
    "CREATE TABLE IF NOT EXISTS $TABLE_PLACES (id INTEGER PRIMARY KEY CHECK (id = 1), list TEXT NOT NULL)"

private val random = SecureRandom()

/** The stored list, or null before the first place. */
fun DatabaseHelper.readPlaces(): String? =
    readableDatabase.rawQuery("SELECT list FROM $TABLE_PLACES WHERE id = 1", null).use {
        if (it.moveToFirst()) it.getString(0) else null
    }

/**
 * Stores [next] only while the stored list is still [expected], null for none, so a write that read an older list
 * returns false instead of dropping a change made since.
 */
fun DatabaseHelper.replacePlaces(expected: String?, next: String): Boolean {
    requireNotRestoring()
    val db = writableDatabase
    return if (expected == null) {
        db.compileStatement("INSERT OR IGNORE INTO $TABLE_PLACES (id, list) VALUES (1, ?)").use {
            it.bindString(1, next)
            it.executeInsert() != -1L
        }
    } else {
        db.compileStatement("UPDATE $TABLE_PLACES SET list = ? WHERE id = 1 AND list = ?").use {
            it.bindString(1, next)
            it.bindString(2, expected)
            it.executeUpdateDelete() == 1
        }
    }
}

/** A new place ID: 16 random bytes as base64url without padding. */
fun newPlaceId(): String {
    val bytes = ByteArray(16).also(random::nextBytes)
    return Base64.getUrlEncoder().withoutPadding().encodeToString(bytes)
}
