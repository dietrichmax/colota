/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

package com.Colota.colotaserver.format

import org.json.JSONException
import org.json.JSONObject

private const val MAX_DEPTH = 64
private const val HEX = "0123456789abcdefABCDEF"

/**
 * [text] as an object, only if it is JSON as RFC 8259 has it and the browser reads it, with objects and arrays nested
 * at most 64 deep, else a [JSONException]. Android's parser also takes comments, single quotes, bare words and text
 * after the end, and a deeply nested text overflows its stack.
 */
internal fun strictJson(text: String): JSONObject {
    StrictScan(text).document()
    return JSONObject(text)
}

private class StrictScan(private val text: String) {
    private var at = 0

    fun document() {
        value(1)
        space()
        if (at != text.length) fail()
    }

    private fun value(depth: Int) {
        space()
        when (peek()) {
            '{' -> members('}', depth) {
                string()
                space()
                if (next() != ':') fail()
                value(depth + 1)
            }
            '[' -> members(']', depth) { value(depth + 1) }
            '"' -> string()
            't' -> word("true")
            'f' -> word("false")
            'n' -> word("null")
            else -> number()
        }
    }

    private inline fun members(close: Char, depth: Int, member: () -> Unit) {
        if (depth > MAX_DEPTH) fail()
        at++
        space()
        if (peek() == close) {
            at++
            return
        }
        while (true) {
            space()
            member()
            space()
            when (next()) {
                close -> return
                ',' -> Unit
                else -> fail()
            }
        }
    }

    private fun string() {
        if (next() != '"') fail()
        while (true) {
            when (val char = next()) {
                '"' -> return
                '\\' -> when (next()) {
                    '"', '\\', '/', 'b', 'f', 'n', 'r', 't' -> Unit
                    'u' -> repeat(4) { if (next() !in HEX) fail() }
                    else -> fail()
                }
                else -> if (char < ' ') fail()
            }
        }
    }

    // Read by hand, since on Android a Regex match copies the whole text, once for every number.
    private fun number() {
        if (peek() == '-') at++
        if (peek() == '0') at++ else digits()
        if (at < text.length && text[at] == '.') {
            at++
            digits()
        }
        if (at < text.length && text[at] in "eE") {
            at++
            if (peek() in "+-") at++
            digits()
        }
    }

    private fun digits() {
        if (peek() !in '0'..'9') fail()
        while (at < text.length && text[at] in '0'..'9') at++
    }

    private fun word(word: String) {
        if (!text.startsWith(word, at)) fail()
        at += word.length
    }

    private fun space() {
        while (at < text.length && text[at] in " \t\n\r") at++
    }

    private fun peek(): Char = if (at < text.length) text[at] else fail()

    private fun next(): Char = peek().also { at++ }

    private fun fail(): Nothing = throw JSONException("Not JSON")
}
