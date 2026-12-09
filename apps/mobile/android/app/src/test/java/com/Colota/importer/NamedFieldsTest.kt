/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

package com.Colota.importer

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class NamedFieldsTest {

    @Test
    fun `reads GDAL's time with its offset, which QGIS writes to CSV and KML`() {
        assertEquals(1_700_000_000L, NamedFields.textSeconds("2023/11/14 22:13:20+00"))
        assertEquals(1_699_907_584L, NamedFields.textSeconds("2023/11/14 02:03:04.500+0530"))
        assertEquals(1_699_938_184L, NamedFields.textSeconds("2023/11/14 02:03:04-03"))
    }

    @Test
    fun `a GDAL time without an offset names no instant and reads as no time`() {
        assertNull(NamedFields.textSeconds("2023/11/14 22:13:20"))
        assertNull(NamedFields.textSeconds("2023/02/30 22:13:20+00"))
    }

    @Test
    fun `ISO 8601 still reads first`() {
        assertEquals(1_700_000_000L, NamedFields.textSeconds("2023-11-14T22:13:20.000Z"))
    }

    @Test
    fun `an epoch time in milliseconds reads as seconds`() {
        assertEquals(1_700_000_000L, NamedFields.epochSeconds(1_700_000_000.0))
        assertEquals(1_700_000_000L, NamedFields.epochSeconds(1_700_000_000_123.0))
    }
}
