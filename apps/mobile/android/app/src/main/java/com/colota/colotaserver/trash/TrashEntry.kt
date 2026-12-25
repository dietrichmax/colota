/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

package com.Colota.colotaserver.trash

import com.Colota.colotaserver.StoredTrash
import com.Colota.colotaserver.format.ColotaObjects
import com.Colota.colotaserver.format.TrashContent
import java.time.ZoneId

/** An opened entry of the account's trash. It hides only points recorded until [trashedAt], in Unix seconds. */
internal class TrashEntry(val id: String, private val content: TrashContent, private val trashedAt: Long) {

    /** The first and last second a point of the entry can have; empty when it hides nothing. */
    val seconds: LongRange = content.seconds.first..minOf(content.seconds.last, trashedAt)

    /** Whether a point at [timestamp] in [zone] lies in the entry, by the browser's rule. */
    fun hides(timestamp: Long, zone: ZoneId): Boolean = timestamp <= trashedAt && content.hides(timestamp, zone)

    companion object {
        /** Null when [blockKey] doesn't open the entry or it breaks a rule of FORMATS.md, so it hides nothing. */
        fun open(stored: StoredTrash, blockKey: ByteArray): TrashEntry? =
            ColotaObjects.openTrash(stored.id, stored.sealed, blockKey)?.let(TrashContent::of)
                ?.let { TrashEntry(stored.id, it, stored.trashedAt) }
    }
}
