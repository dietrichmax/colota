package com.Colota.sync.colota

import org.json.JSONObject
import java.io.File
import javax.crypto.Cipher
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec

/** The server's test vectors, `fixtures/server/v2.json`: what the phone writes, the server and browser must read. */
internal val serverFixture: JSONObject by lazy {
    JSONObject(
        generateSequence(File(System.getProperty("user.dir")).absoluteFile) { it.parentFile }
            .map { File(it, "fixtures/server/v2.json") }
            .first { it.isFile }
            .readText()
    )
}

/** What a live link's viewer does with the key from the link: the block's header JSON and its padded plaintext. */
internal fun openLive(block: ByteArray, key: ByteArray): Pair<ByteArray, ByteArray> {
    val (json, iv, sealed) = Signed.unframe(block, 3)!!
    val plaintext = Cipher.getInstance("AES/GCM/NoPadding").run {
        init(Cipher.DECRYPT_MODE, SecretKeySpec(key, "AES"), GCMParameterSpec(128, iv))
        updateAAD(Signed.frame(listOf("colota/live/v1".toByteArray(), json)))
        doFinal(sealed)
    }
    return json to plaintext
}
