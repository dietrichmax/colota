/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

package com.Colota.colotaserver.format

import kotlin.math.abs

private const val MAX_SAFE = (1L shl 53) - 1

/** A whole number as JavaScript holds one exactly, from [min] on; JSON may write it as 1.0 or 1e3. */
internal fun wholeNumber(value: Any?, min: Long): Long? {
    val number = when (value) {
        is Int, is Long -> (value as Number).toLong()
        is Number -> value.toDouble().takeIf { it % 1.0 == 0.0 && abs(it) <= MAX_SAFE }?.toLong() ?: return null
        else -> return null
    }
    return number.takeIf { it in min..MAX_SAFE }
}
