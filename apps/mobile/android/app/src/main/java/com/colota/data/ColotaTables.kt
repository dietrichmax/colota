/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

package com.Colota.data

import android.database.sqlite.SQLiteDatabase
import com.Colota.data.DatabaseHelper.Companion.TABLE_LOCATIONS

/**
 * What this phone keeps of its Colota Server sync: the card the state belongs to, per UTC day the series and day key,
 * the sealed blocks, the key copies still to send, the points in the account's trash and the trash entry being deleted
 * for good.
 */
internal object ColotaTables {

    const val STATE = "colota_state"
    const val DAYS = "colota_days"
    const val BLOCKS = "colota_blocks"
    const val KEY_COPIES = "colota_key_copies"
    const val HISTORY = "colota_history"
    const val TRASH = "colota_trash"
    const val PURGE = "colota_purge"
    const val PURGE_DAYS = "colota_purge_days"

    const val PENDING = 0
    const val STORED = 1

    // The server takes days from 2000-01-01 to tomorrow.
    const val FIRST_DAY = 10_957

    /** A locations row this phone sends: above `base_id` and not taken from the account's history. */
    const val OWN = "(id > (SELECT base_id FROM $STATE) AND id NOT IN (SELECT id FROM $HISTORY))"

    /**
     * A locations row a bulk delete may take: unpaired, before the server's range, taken unedited from the account's
     * history or in a day the server holds.
     */
    const val BACKED_UP = "(NOT EXISTS (SELECT 1 FROM $STATE) OR timestamp / 86400 < $FIRST_DAY OR " +
        "id IN (SELECT id FROM $HISTORY WHERE edited = 0) OR ($OWN AND id <= (SELECT seen_id FROM $STATE) AND " +
        "timestamp / 86400 IN (SELECT d.day FROM $DAYS d WHERE d.dirty = 0 AND d.edits = 0 AND " +
        "NOT EXISTS (SELECT 1 FROM $BLOCKS b WHERE b.day = d.day AND b.state = $PENDING))))"

    // Every edit of a point that is ever sent counts, even of one no block holds yet, since a pass may be sealing it
    // without the edit.
    const val MARK_EDITED = "UPDATE $DAYS SET edits = edits + 1, dirty = 1 " +
        "WHERE day = (SELECT timestamp / 86400 FROM $TABLE_LOCATIONS " +
        "WHERE id = ? AND $OWN)"

    // The server can't take an edit of a history point yet, so the point stays out of bulk deletes.
    const val MARK_HISTORY_EDITED = "UPDATE $HISTORY SET edited = 1 WHERE id = ?"

    // One row: the card whose keys sealed every block here. `card_bytes` is the card as signed, `registered` is set
    // once the server took it. `seen_id` is the last locations id given to a day. Points at or below `base_id` are
    // never sent: they were on the phone when it took over an account, or came back with a backup. `uploaded_at` is
    // when the server last stored a block, `failure` and `failure_status` why the last pass stopped (see ColotaStatus).
    private const val CREATE_STATE = """
        CREATE TABLE $STATE (
            id INTEGER PRIMARY KEY CHECK (id = 1),
            account TEXT NOT NULL,
            device TEXT NOT NULL,
            generation INTEGER NOT NULL,
            root TEXT NOT NULL,
            recovery TEXT NOT NULL,
            kem TEXT NOT NULL,
            sign TEXT NOT NULL,
            card_bytes BLOB NOT NULL,
            registered INTEGER NOT NULL,
            seen_id INTEGER NOT NULL,
            base_id INTEGER NOT NULL,
            uploaded_at INTEGER,
            failure TEXT,
            failure_status INTEGER
        )
    """

    // A point's upload number is its id minus `upload_base`. `sealed_key` is the day key sealed by ColotaKeys. `dirty`
    // is cleared when the day is planned and set again by new points, an edit and a block the server stored; `over`
    // says whether the day was last planned as over. `edits` counts point edits that no `day` block holds yet.
    // `refused` holds the result that stopped the day, at `refused_at`. Blocks are sealed at `not_before` or later, the
    // server's time of the day's last delete, so a phone clock behind the server's doesn't seal them as deleted.
    private const val CREATE_DAYS = """
        CREATE TABLE $DAYS (
            day INTEGER PRIMARY KEY,
            series TEXT NOT NULL,
            upload_base INTEGER NOT NULL,
            key_id TEXT,
            sealed_key TEXT,
            dirty INTEGER NOT NULL,
            over INTEGER NOT NULL,
            edits INTEGER NOT NULL,
            refused TEXT,
            refused_at INTEGER,
            not_before INTEGER NOT NULL DEFAULT 0
        )
    """

    // `replaces` holds the replaced hashes separated by spaces; `bytes` are sent again until the server holds them.
    private const val CREATE_BLOCKS = """
        CREATE TABLE $BLOCKS (
            hash TEXT PRIMARY KEY,
            day INTEGER NOT NULL,
            series TEXT NOT NULL,
            first INTEGER NOT NULL,
            last INTEGER NOT NULL,
            count INTEGER NOT NULL,
            kind TEXT NOT NULL,
            replaces TEXT NOT NULL,
            bytes BLOB,
            state INTEGER NOT NULL
        )
    """

    private const val CREATE_KEY_COPIES = """
        CREATE TABLE $KEY_COPIES (
            key_id TEXT NOT NULL,
            reader TEXT NOT NULL,
            day INTEGER NOT NULL,
            bytes BLOB NOT NULL,
            PRIMARY KEY (key_id, reader)
        )
    """

    // The locations ids this phone took from the account's history: the server holds them, so they never go up.
    private const val CREATE_HISTORY =
        "CREATE TABLE $HISTORY (id INTEGER PRIMARY KEY, edited INTEGER NOT NULL DEFAULT 0)"

    // The locations rows the user moved to the trash, by the server's `entry`, with every column, so they go back as
    // they were when the entry is restored.
    private const val CREATE_TRASH = """
        CREATE TABLE $TRASH (
            entry TEXT NOT NULL,
            id INTEGER PRIMARY KEY,
            latitude REAL NOT NULL,
            longitude REAL NOT NULL,
            accuracy INTEGER,
            altitude INTEGER,
            speed INTEGER,
            bearing REAL,
            battery INTEGER,
            battery_status INTEGER,
            timestamp INTEGER NOT NULL,
            endpoint TEXT,
            sent INTEGER NOT NULL,
            note TEXT,
            created_at INTEGER NOT NULL,
            time_zone TEXT
        )
    """

    // The due trash entry this phone deletes for good, one at a time; `read` once every day of it was read back.
    private const val CREATE_PURGE = "CREATE TABLE $PURGE (entry TEXT PRIMARY KEY, read INTEGER NOT NULL)"

    // The UTC days of that entry still to delete. `points` are the day's other points the phone doesn't send itself,
    // encoded as in a block, sealed again once the day is deleted.
    private const val CREATE_PURGE_DAYS = "CREATE TABLE $PURGE_DAYS (day INTEGER PRIMARY KEY, points BLOB NOT NULL)"

    fun create(db: SQLiteDatabase) {
        val tables = listOf(
            CREATE_STATE, CREATE_DAYS, CREATE_BLOCKS, CREATE_KEY_COPIES, CREATE_HISTORY, CREATE_TRASH, CREATE_PURGE,
            CREATE_PURGE_DAYS
        )
        for (statement in tables) {
            db.execSQL(statement)
        }
        db.execSQL("CREATE INDEX idx_colota_blocks_day ON $BLOCKS(day, series)")
        db.execSQL("CREATE INDEX idx_colota_trash_entry ON $TRASH(entry)")
    }
}
