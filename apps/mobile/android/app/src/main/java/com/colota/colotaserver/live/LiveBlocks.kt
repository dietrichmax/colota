/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

package com.Colota.colotaserver.live

import android.database.sqlite.SQLiteDatabase
import com.Colota.colotaserver.blocks.PointRows
import com.Colota.colotaserver.format.BlockPoints
import com.Colota.colotaserver.format.ColotaObjects
import com.Colota.colotaserver.format.LiveHeader
import java.util.Base64

/** The next blocks a live link sends, sealed under its own key. */
internal object LiveBlocks {

    // An hour at one point a second packs to well under the server's 2 MiB per block.
    private const val POINTS_PER_BLOCK = 3600
    private const val POINTS_PER_PASS = 10 * POINTS_PER_BLOCK

    /** [after] is the newest `locations` id the blocks hold, where the link's cursor moves once the server answered. */
    class Batch(val blocks: List<ByteArray>, val after: Long)

    /** One block per UTC day and hour's worth of points, null when nothing new was recorded. */
    fun next(db: SQLiteDatabase, link: LiveLink, sealed: Long): Batch? {
        val rows = PointRows.live(db, link.after, link.createdAt, POINTS_PER_PASS)
        if (rows.isEmpty()) return null
        val linkId = Base64.getEncoder().encodeToString(Base64.getUrlDecoder().decode(link.id))
        val blocks = rows.groupBy { it.day }.flatMap { (day, points) ->
            points.chunked(POINTS_PER_BLOCK).map { chunk ->
                val plaintext = BlockPoints.pack(BlockPoints.encode(chunk.map { it.point }))
                ColotaObjects.sealLive(LiveHeader(linkId, day, sealed), plaintext, link.key)
            }
        }
        return Batch(blocks, rows.last().id)
    }
}
