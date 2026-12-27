package com.Colota.export

import java.io.File

/** What an export of [pages] writes, each one a page of the database read. */
internal fun exportText(format: String, vararg pages: List<Map<String, Any?>>): String {
    val file = File.createTempFile("export", null)
    val left = pages.filter { it.isNotEmpty() }.iterator()
    try {
        ExportConverters.exportToFile(format, file) { _, _ -> if (left.hasNext()) left.next() else emptyList() }
        return file.readText()
    } finally {
        file.delete()
    }
}
