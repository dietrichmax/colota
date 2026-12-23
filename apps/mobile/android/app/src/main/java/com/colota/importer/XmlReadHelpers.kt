/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

package com.Colota.importer

import org.xmlpull.v1.XmlPullParser
import org.xmlpull.v1.XmlPullParserException

/** [truncated] is true when the file ends before its root element does, so rows may be missing. */
data class XmlReadResult(val invalid: Int, val truncated: Boolean)

internal fun XmlPullParser.readTextOrNull(): String? {
    val event = next()
    if (event != XmlPullParser.TEXT) return null
    val value = text?.trim()?.takeIf { it.isNotEmpty() }
    next()
    return value
}

internal fun XmlPullParser.skipElement() {
    if (eventType != XmlPullParser.START_TAG) return
    var depth = 1
    while (depth > 0) {
        when (next()) {
            XmlPullParser.END_TAG -> depth--
            XmlPullParser.START_TAG -> depth++
            XmlPullParser.END_DOCUMENT -> return
        }
    }
}

/** Runs [onStart] on each start tag up to the end of [container], which a file cut off inside it never reaches. */
internal inline fun XmlPullParser.forEachStartTag(container: String, onStart: () -> Unit) {
    while (true) {
        when (next()) {
            XmlPullParser.START_TAG -> onStart()
            XmlPullParser.END_TAG -> if (name == container) return
            XmlPullParser.END_DOCUMENT -> throw XmlPullParserException("The file ends inside <$container>")
        }
    }
}
