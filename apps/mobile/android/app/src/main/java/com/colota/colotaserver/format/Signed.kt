/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

package com.Colota.colotaserver.format

import java.io.ByteArrayOutputStream
import java.nio.ByteBuffer

/** The byte forms of `apps/server/FORMATS.md`: framed parts and exact JSON. */
object Signed {

    fun frame(parts: List<ByteArray>): ByteArray {
        val out = ByteArrayOutputStream()
        for (part in parts) {
            out.write(ByteBuffer.allocate(4).putInt(part.size).array())
            out.write(part)
        }
        return out.toByteArray()
    }

    /** The parts, or null unless `bytes` holds exactly `expected` complete ones. */
    fun unframe(bytes: ByteArray, expected: Int): List<ByteArray>? {
        val parts = mutableListOf<ByteArray>()
        var at = 0
        while (at < bytes.size) {
            if (at + 4 > bytes.size) return null
            val size = ByteBuffer.wrap(bytes, at, 4).int.toLong() and 0xFFFFFFFFL
            if (at + 4 + size > bytes.size) return null
            parts.add(bytes.copyOfRange(at + 4, at + 4 + size.toInt()))
            at += 4 + size.toInt()
        }
        return parts.takeIf { it.size == expected }
    }

    /** JSON in its one exact form, as the server checks it: these fields in this order, no spaces, plain integers. */
    fun exactJson(vararg fields: Pair<String, Any>): ByteArray =
        fields.joinToString(",", "{", "}") { (name, value) -> "${quote(name)}:${jsonValue(value)}" }.toByteArray()

    private fun jsonValue(value: Any): String = when (value) {
        is Int, is Long -> value.toString()
        is String -> quote(value)
        is List<*> -> value.joinToString(",", "[", "]") { quote(it as String) }
        else -> throw IllegalArgumentException("No exact JSON for ${value::class.simpleName}")
    }

    // Every value is base64, a UUID or a fixed word, so none needs escaping.
    private fun quote(text: String): String {
        require(text.all { it in ' '..'~' && it != '"' && it != '\\' }) { "Not a plain ASCII value" }
        return "\"$text\""
    }
}
