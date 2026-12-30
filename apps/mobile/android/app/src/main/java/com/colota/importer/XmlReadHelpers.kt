/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

package com.Colota.importer

import android.util.Xml
import org.xmlpull.v1.XmlPullParser
import org.xmlpull.v1.XmlPullParserException
import java.io.InputStream

/** [truncated] is true when the file ends before its root element does, so rows may be missing. */
data class XmlReadResult(val invalid: Int, val truncated: Boolean)

/** A parser at the root element of [input]. A DOCTYPE before it is refused, since its entities could fill the heap. */
internal fun xmlParser(input: InputStream): XmlPullParser = Xml.newPullParser().apply {
    setFeature(XmlPullParser.FEATURE_PROCESS_NAMESPACES, true)
    setInput(input, null)
    var event = nextToken()
    while (event != XmlPullParser.START_TAG && event != XmlPullParser.END_DOCUMENT) {
        if (event == XmlPullParser.DOCDECL) {
            throw UnsupportedFormatException("XML files with DOCTYPE declarations are not supported")
        }
        event = nextToken()
    }
}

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
