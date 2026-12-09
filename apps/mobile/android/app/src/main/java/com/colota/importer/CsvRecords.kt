/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

package com.Colota.importer

import java.io.BufferedReader

/** CSV records whose quoted fields may run over line breaks, as a multi-line note does. */
internal class CsvRecords(private val reader: BufferedReader) {

    private val pending = ArrayDeque<String>()

    /**
     * The next non-blank record's fields, null at the end. A quote that stays open for
     * [MAX_LINES] lines or to the end gives an empty list for its own line, and the lines
     * after it are read again as records of their own.
     */
    fun next(): List<String>? {
        var line = nextLine() ?: return null
        while (line.isBlank()) line = nextLine() ?: return null
        CsvParser.splitCsvLine(line)?.let { return it }
        val more = ArrayList<String>()
        var record = line
        while (more.size < MAX_LINES) {
            val next = nextLine() ?: break
            more.add(next)
            record += "\n" + next
            CsvParser.splitCsvLine(record)?.let { return it }
        }
        pending.addAll(0, more)
        return emptyList()
    }

    private fun nextLine(): String? = pending.removeFirstOrNull() ?: reader.readLine()

    private companion object {
        const val MAX_LINES = 20
    }
}
