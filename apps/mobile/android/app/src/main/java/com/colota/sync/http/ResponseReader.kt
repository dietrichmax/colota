/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

package com.Colota.sync.http

import java.net.HttpURLConnection

/** Turns the reply on a connection into a result, then closes it. */
internal object ResponseReader {

    private const val ERROR_BODY_MAX_CHARS = 200
    private const val ERROR_BODY_READ_CHARS = 4096
    private val WHITESPACE = Regex("\\s+")

    fun readResponse(connection: HttpURLConnection): RequestResult {
        val responseCode = connection.responseCode
        try {
            if (responseCode in 200..299) return RequestResult(responseCode)
            val errorBody = readErrorBody(connection)
            return RequestResult(
                responseCode,
                errorMessage = "Server returned $responseCode: $errorBody",
                retryAfterSeconds = if (responseCode == 429) retryAfterOf(connection) else null
            )
        } finally {
            discardBody(connection)
        }
    }

    // disconnect() alone leaves a connection whose reply was never closed in the platform's pool for minutes.
    fun discardBody(connection: HttpURLConnection) {
        try {
            (connection.errorStream ?: connection.inputStream)?.close()
        } catch (_: Exception) {
        }
    }

    private fun retryAfterOf(connection: HttpURLConnection): Long? =
        parseRetryAfter(connection.getHeaderField("Retry-After"), System.currentTimeMillis())

    /**
     * Bounded and single-line. A rate-limited flush logs one of these per rejected point, and an
     * nginx error page is 7 lines each - enough to push real events out of the rolling log file.
     */
    fun readErrorBody(connection: HttpURLConnection): String = try {
        connection.errorStream?.bufferedReader()?.use { reader ->
            generateSequence { reader.read().takeIf { it >= 0 }?.toChar() }.take(ERROR_BODY_READ_CHARS).joinToString("")
        }
            ?.replace(WHITESPACE, " ")?.trim()?.take(ERROR_BODY_MAX_CHARS) ?: "No error body"
    } catch (_: Exception) { "Could not read error body" }
}
