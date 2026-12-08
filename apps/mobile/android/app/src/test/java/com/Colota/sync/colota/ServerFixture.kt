package com.Colota.sync.colota

import org.json.JSONObject
import java.io.File

/** The server's test vectors, `fixtures/server/v2.json`: what the phone writes, the server and browser must read. */
internal val serverFixture: JSONObject by lazy {
    JSONObject(
        generateSequence(File(System.getProperty("user.dir")).absoluteFile) { it.parentFile }
            .map { File(it, "fixtures/server/v2.json") }
            .first { it.isFile }
            .readText()
    )
}
