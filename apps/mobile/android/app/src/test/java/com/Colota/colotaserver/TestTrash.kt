package com.Colota.colotaserver

import com.Colota.colotaserver.format.ColotaObjects
import org.json.JSONObject
import java.time.LocalDate
import java.util.Base64

/** The content of a trash entry of the dates [from] to [to]. */
internal fun trashedDays(from: LocalDate, to: LocalDate = from) =
    """{"kind":"days","from":"$from","to":"$to","points":1}"""

/** The content of a trash entry of the seconds in [ranges]. */
internal fun trashedTimes(vararg ranges: LongRange) = ranges
    .joinToString(",", """{"kind":"span","zone":"UTC","ranges":[""", """],"points":1}""") { "[${it.first},${it.last}]" }

/** A trash entry as the browser seals [content] under [blockKey] and the server lists it. */
internal fun storedTrash(
    blockKey: ByteArray, id: String, content: String, trashedAt: Long, due: Boolean = false
) = StoredTrash(id, ColotaObjects.sealTrash(id, content, blockKey, ColotaObjects.randomBytes(12)), trashedAt, due)

/** [entry] as `GET /v1/trash` lists it. */
internal fun trashJson(entry: StoredTrash): JSONObject =
    JSONObject().put("id", entry.id).put("sealed", Base64.getEncoder().encodeToString(entry.sealed))
        .put("trashedAt", entry.trashedAt).put("due", entry.due)
