package com.Colota.importer

import java.io.InputStream
import java.util.concurrent.atomic.AtomicBoolean

/** What a parser handed over, kept in a list, which only a test file is small enough for. */
internal data class ParseResult(val rows: List<ImportRow>, val invalid: Int)

private fun collect(read: ((ImportRow) -> Unit) -> Int): ParseResult {
    val rows = ArrayList<ImportRow>()
    val invalid = read { rows.add(it) }
    return ParseResult(rows, invalid)
}

internal fun CsvParser.parse(input: InputStream, cancelled: AtomicBoolean, nowSec: Long) =
    collect { read(input, cancelled, nowSec, it) }

internal fun GeoJsonParser.parse(input: InputStream, cancelled: AtomicBoolean, nowSec: Long) =
    collect { read(input, cancelled, nowSec, it) }

internal fun GoogleTimelineParser.parse(input: InputStream, cancelled: AtomicBoolean, nowSec: Long) =
    collect { read(input, cancelled, nowSec, it) }

internal fun GpxParser.parse(input: InputStream, cancelled: AtomicBoolean, nowSec: Long) =
    collect { read(input, cancelled, nowSec, it) }

internal fun KmlParser.parse(input: InputStream, cancelled: AtomicBoolean, nowSec: Long) =
    collect { read(input, cancelled, nowSec, it) }

internal fun DawarichArchiveParser.parse(input: InputStream, cancelled: AtomicBoolean, nowSec: Long) =
    collect { read(input, cancelled, nowSec, it) }

internal fun GeoPulseArchiveParser.parse(input: InputStream, cancelled: AtomicBoolean, nowSec: Long) =
    collect { read(input, cancelled, nowSec, it) }
