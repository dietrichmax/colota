package com.Colota.sync.colota

import org.json.JSONObject
import java.io.File

/** The server's test vectors, `fixtures/server/v1.json`: what the phone writes must be what the server and browser read. */
internal val serverFixture: JSONObject by lazy {
    JSONObject(
        generateSequence(File(System.getProperty("user.dir")).absoluteFile) { it.parentFile }
            .map { File(it, "fixtures/server/v1.json") }
            .first { it.isFile }
            .readText()
    )
}

/** A card as the fixture lists its header. */
internal fun cardOf(json: JSONObject) = Card(
    json.getString("account"), json.getString("device"), json.getInt("generation"), json.getString("root"),
    json.getString("recovery"), json.getString("kem"), json.getString("sign")
)
