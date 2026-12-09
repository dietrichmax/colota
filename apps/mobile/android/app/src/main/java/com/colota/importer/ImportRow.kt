/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

package com.Colota.importer

/** Normalised location row produced by a parser. Timestamp is Unix seconds; zone is an IANA name, null for the phone's. */
data class ImportRow(
    val timestamp: Long,
    val latitude: Double,
    val longitude: Double,
    val accuracy: Int?,
    val altitude: Int?,
    val speed: Int?,
    val bearing: Double?,
    val battery: Int?,
    val note: String? = null,
    val batteryStatus: Int? = null,
    val zone: String? = null,
)
