package com.Colota.importer

internal const val DAWARICH_MANIFEST = """{"format_version":2,"dawarich_version":"1.23.0","counts":{"points":2}}"""

/** One line of an account export's points file, with the keys Colota reads and one it skips. */
internal fun dawarichPoint(ts: Long, lat: Double = 52.5, lon: Double = 13.4, extra: String = ""): String =
    """{"timestamp":$ts,"latitude":$lat,"longitude":$lon,"raw_data":"{\"x\":1}"$extra}"""
