/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

package com.Colota.importer

import java.util.concurrent.atomic.AtomicBoolean
import java.util.zip.ZipInputStream

private const val SKIP_BUFFER = 64 * 1024

// ZipInputStream inflates a skipped entry to its end without looking at the cancel flag.
internal fun ZipInputStream.skipEntry(cancelled: AtomicBoolean) {
    val buffer = ByteArray(SKIP_BUFFER)
    while (read(buffer) >= 0) {
        if (cancelled.get()) throw InterruptedException("Import cancelled")
    }
}
