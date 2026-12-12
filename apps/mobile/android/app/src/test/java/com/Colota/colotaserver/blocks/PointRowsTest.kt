package com.Colota.colotaserver.blocks

import org.junit.Assert.assertEquals
import org.junit.Test

class PointRowsTest {

    @Test
    fun `zones a browser can't read become an IANA name, so every reader finds the point's local day`() {
        assertEquals("Asia/Calcutta", PointRows.ianaZone("Asia/Calcutta"))
        assertEquals("Etc/GMT-5", PointRows.ianaZone("GMT+05:00"))
        assertEquals("Etc/GMT+3", PointRows.ianaZone("GMT-03:00"))
        assertEquals("UTC", PointRows.ianaZone("GMT+05:30"))
        assertEquals("UTC", PointRows.ianaZone("not a zone"))
        assertEquals("UTC", PointRows.ianaZone(null))
    }
}
