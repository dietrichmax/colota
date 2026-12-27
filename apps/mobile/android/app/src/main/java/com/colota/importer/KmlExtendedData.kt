/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

package com.Colota.importer

import org.xmlpull.v1.XmlPullParser

/** A Placemark's `ExtendedData` by lowercase name: `Data` with a `value`, as Colota writes it, and `SimpleData`, as GDAL does. */
internal object KmlExtendedData {

    fun read(parser: XmlPullParser): Map<String, String> {
        val values = HashMap<String, String>()
        parser.forEachStartTag("ExtendedData") {
            val name = parser.getAttributeValue(null, "name")?.lowercase()
            val text = when (parser.name) {
                "Data" -> readValue(parser)
                "SimpleData" -> parser.readTextOrNull()
                "SchemaData" -> null
                else -> { parser.skipElement(); null }
            }
            if (name != null && text != null) values[name] = text
        }
        return values
    }

    private fun readValue(parser: XmlPullParser): String? {
        var value: String? = null
        parser.forEachStartTag("Data") {
            if (parser.name == "value") value = parser.readTextOrNull() else parser.skipElement()
        }
        return value
    }
}
