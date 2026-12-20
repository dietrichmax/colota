/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

package com.Colota.colotaserver.format

/**
 * What the phone tells Devices & access about itself (`apps/server/FORMATS.md`, Device Status), without the time it is
 * sealed, so two statuses compare by what they say.
 */
data class DeviceStatus(
    val model: String,
    val android: String,
    val app: String,
    val tracking: Boolean,
    val locationOn: Boolean,
    val locationAlways: Boolean,
    val locationPrecise: Boolean,
    val batteryOptimized: Boolean,
    val unsent: Int,
    val unsentSince: Long?
) {

    companion object {
        const val SIZE = 512
    }

    /** The JSON sealed at [sealed] in Unix seconds, padded with spaces to [SIZE] bytes, [model] shortened to fit. */
    fun plaintext(sealed: Long): ByteArray {
        var shown = model
        while (true) {
            val json = json(sealed, shown)
            if (json.size <= SIZE) return json + ByteArray(SIZE - json.size) { ' '.code.toByte() }
            require(shown.isNotEmpty()) { "The status doesn't fit" }
            shown = shown.dropLast(if (shown.length > 1 && shown.last().isLowSurrogate()) 2 else 1)
        }
    }

    private fun json(sealed: Long, model: String): ByteArray = listOf(
        "sealed" to sealed.toString(),
        "model" to quote(model),
        "android" to quote(android),
        "app" to quote(app),
        "tracking" to tracking.toString(),
        "locationOn" to locationOn.toString(),
        "locationAlways" to locationAlways.toString(),
        "locationPrecise" to locationPrecise.toString(),
        "batteryOptimized" to batteryOptimized.toString(),
        "unsent" to unsent.toString(),
        "unsentSince" to (unsentSince?.toString() ?: "null")
    ).joinToString(",", "{", "}") { (name, value) -> "\"$name\":$value" }.toByteArray()

    private fun quote(text: String) = buildString {
        append('"')
        for (char in text) {
            when {
                char == '"' || char == '\\' -> append('\\').append(char)
                char < ' ' -> append("\\u%04x".format(char.code))
                else -> append(char)
            }
        }
        append('"')
    }
}
