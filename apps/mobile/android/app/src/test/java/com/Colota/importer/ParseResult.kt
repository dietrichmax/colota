package com.Colota.importer

import java.io.InputStream
import java.util.concurrent.ExecutionException
import java.util.concurrent.FutureTask
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.concurrent.thread

/** What a parser handed over, kept in a list, which only a test file is small enough for. */
internal data class ParseResult(val rows: List<ImportRow>, val invalid: Int, val truncated: Boolean = false)

private fun collect(read: ((ImportRow) -> Unit) -> Int): ParseResult {
    val rows = ArrayList<ImportRow>()
    val invalid = read { rows.add(it) }
    return ParseResult(rows, invalid)
}

private fun collectXml(read: ((ImportRow) -> Unit) -> XmlReadResult): ParseResult {
    var truncated = false
    val parsed = collect { out -> read(out).also { truncated = it.truncated }.invalid }
    return parsed.copy(truncated = truncated)
}

internal fun CsvParser.parse(input: InputStream, cancelled: AtomicBoolean, nowSec: Long) =
    collect { read(input, cancelled, nowSec, it) }

internal fun GeoJsonParser.parse(input: InputStream, cancelled: AtomicBoolean, nowSec: Long) =
    collect { read(input, cancelled, nowSec, it) }

internal fun GoogleTimelineParser.parse(input: InputStream, cancelled: AtomicBoolean, nowSec: Long) =
    collect { read(input, cancelled, nowSec, it) }

internal fun GpxParser.parse(input: InputStream, cancelled: AtomicBoolean, nowSec: Long) =
    collectXml { read(input, cancelled, nowSec, it) }

internal fun KmlParser.parse(input: InputStream, cancelled: AtomicBoolean, nowSec: Long) =
    collectXml { read(input, cancelled, nowSec, it) }

internal fun DawarichArchiveParser.parse(input: InputStream, cancelled: AtomicBoolean, nowSec: Long) =
    collect { read(input, cancelled, nowSec, it) }

internal fun GeoPulseArchiveParser.parse(input: InputStream, cancelled: AtomicBoolean, nowSec: Long) =
    collect { read(input, cancelled, nowSec, it) }

/** [xml] cut off after each of its tags but the last. */
internal fun cutsAfterTags(xml: String): List<String> =
    xml.indices.filter { xml[it] == '>' && it < xml.lastIndex }.map { xml.substring(0, it + 1) }

/** Runs [parse] on a thread of its own: a parser that reads forever ignores JUnit's timeout, which only interrupts. */
internal fun <T> withinSeconds(parse: () -> T): T {
    val task = FutureTask(parse)
    thread(isDaemon = true) { task.run() }
    return try {
        task.get(10, TimeUnit.SECONDS)
    } catch (e: ExecutionException) {
        throw e.cause ?: e
    }
}
