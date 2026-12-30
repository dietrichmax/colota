package com.Colota.colotaserver.format

import org.json.JSONException
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Test

class StrictJsonTest {

    @Test
    fun `JSON as the browser reads it is read, in every form a value can take`() {
        val read = strictJson(
            """ { "text" : "a\"b\\c\/d\u00e9\n", "numbers":[0,-1,1.5,1e3,2E-2,-0.0,1e+21], "none":null,
                "yes":true,"no":false,"empty":{},"list":[ ] } """
        )
        assertEquals("a\"b\\c/dé\n", read.getString("text"))
        assertEquals(7, read.getJSONArray("numbers").length())
        assertEquals(1000.0, read.getJSONArray("numbers").getDouble(3), 0.0)
        assertEquals(-1.5e-7, strictJson("""{"a":-0.15E-6}""").getDouble("a"), 1e-20)
    }

    @Test
    fun `text Android's parser takes and the browser refuses is refused, so both read the same list or neither`() {
        val loose = listOf(
            """{"a":1} x""", """{"a":1}{}""", """{'a':1}""", """{a:1}""", """{"a":'b'}""", """{"a":b}""",
            """{"a"=1}""", """{"a"=>1}""", """{"a":1;"b":2}""", """{"a":1,}""", """{"a":[1,]}""", """{"a":[1 2]}""",
            """{"a":01}""", """{"a":+1}""", """{"a":0x1}""", """{"a":.5}""", """{"a":1.}""", """{"a":NaN}""",
            """{"a":-}""", """{"a":-.5}""", """{"a":1e}""", """{"a":1e+}""", """{"a":1.e2}""", """{"a":1.5.2}""",
            """{"a":1} // note""", """/* note */{"a":1}""", """{"a":1 # note
            }""", "\uFEFF{\"a\":1}", "{\"a\":\"line\nbreak\"}", """{"a":"\x41"}""", """{"a":"\u12g4"}""",
            """{"a":True}""", """{"a":nul}""", """{"a":1""", """{"a":"b}""", "", " ", """[1]""", """"a"""", "1"
        )
        for (text in loose) assertThrows(text, JSONException::class.java) { strictJson(text) }
    }

    @Test
    fun `nesting stops at 64 levels, since a text nested deeper can end Android's parser and the app with it`() {
        for ((open, close) in listOf("[" to "]", """{"a":""" to "}")) {
            fun nested(levels: Int) = """{"a":""" + open.repeat(levels) + "1" + close.repeat(levels) + "}"

            assertEquals(1, strictJson(nested(63)).length())
            assertThrows(JSONException::class.java) { strictJson(nested(64)) }
            assertThrows(JSONException::class.java) { strictJson(nested(200_000)) }
        }
    }
}
