package com.Colota.importer

internal const val GEOPULSE_METADATA =
    """{"exportJobId":"j1","userId":"u1","exportDate":"2026-12-01T10:00:00Z","dataTypes":["rawgps","favorites"],""" +
        """"startDate":"2024-01-01T00:00:00Z","endDate":"2024-12-31T23:59:59Z","format":"geopulse","version":"1.1"}"""

/** One point of `raw-gps-data.json`, with the keys Colota reads and the ones it skips. */
internal fun geoPulsePoint(time: String, lat: Double = 52.5, lon: Double = 13.4, extra: String = ""): String =
    """{"id":1,"timestamp":"$time","latitude":$lat,"longitude":$lon,"source":"COLOTA","deviceId":"phone"$extra}"""

/** `raw-gps-data.json`, with keys on both sides of the points array. */
internal fun geoPulseGpsData(vararg points: String): String =
    """{"dataType":"rawgps","exportDate":"2026-12-01T10:00:00Z","points":[${points.joinToString(",")}],""" +
        """"endDate":"2024-12-31T23:59:59Z"}"""
