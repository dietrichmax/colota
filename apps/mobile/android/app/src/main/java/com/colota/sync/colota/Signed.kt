/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

package com.Colota.sync.colota

import org.bouncycastle.crypto.params.Ed25519PrivateKeyParameters
import org.bouncycastle.crypto.params.Ed25519PublicKeyParameters
import org.bouncycastle.crypto.signers.Ed25519Signer
import java.io.ByteArrayOutputStream
import java.nio.ByteBuffer

/** The signed objects of `apps/server/FORMATS.md`: framed parts, an Ed25519 signature over a label, exact JSON. */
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

    /** `seed` is the 32-byte Ed25519 private key. */
    fun sign(label: String, parts: List<ByteArray>, seed: ByteArray): ByteArray {
        val body = frame(parts)
        val message = frame(listOf(label.toByteArray(), body))
        val signer = Ed25519Signer().apply {
            init(true, Ed25519PrivateKeyParameters(seed, 0))
            update(message, 0, message.size)
        }
        return frame(listOf(body, signer.generateSignature()))
    }

    /** The signed parts, or null unless `publicKey` signed them under `label`. */
    fun verify(publicKey: ByteArray, label: String, bytes: ByteArray, expected: Int): List<ByteArray>? {
        val (body, signature) = unframe(bytes, 2) ?: return null
        val message = frame(listOf(label.toByteArray(), body))
        val verifier = Ed25519Signer().apply {
            init(false, Ed25519PublicKeyParameters(publicKey, 0))
            update(message, 0, message.size)
        }
        return if (verifier.verifySignature(signature)) unframe(body, expected) else null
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
