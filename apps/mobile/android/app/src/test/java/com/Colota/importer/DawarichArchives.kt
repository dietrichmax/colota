package com.Colota.importer

import java.io.ByteArrayOutputStream
import java.util.zip.ZipEntry
import java.util.zip.ZipOutputStream

internal const val DAWARICH_MANIFEST = """{"format_version":2,"dawarich_version":"1.23.0","counts":{"points":2}}"""

/** One line of an account export's points file, with the keys Colota reads and one it skips. */
internal fun dawarichPoint(ts: Long, lat: Double = 52.5, lon: Double = 13.4, extra: String = ""): String =
    """{"timestamp":$ts,"latitude":$lat,"longitude":$lon,"raw_data":"{\"x\":1}"$extra}"""

/** A ZIP laid out like Dawarich's account export, entries in the given order. */
internal fun dawarichArchive(vararg entries: Pair<String, String>): ByteArray {
    val bytes = ByteArrayOutputStream()
    ZipOutputStream(bytes).use { zip ->
        entries.forEach { (name, text) ->
            zip.putNextEntry(ZipEntry(name))
            zip.write(text.toByteArray(Charsets.UTF_8))
            zip.closeEntry()
        }
    }
    return bytes.toByteArray()
}
