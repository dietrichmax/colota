package com.Colota.colotaserver

import com.Colota.colotaserver.format.Signed
import org.json.JSONObject
import java.io.File
import javax.crypto.Cipher
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec

/** The server's test vectors, `fixtures/server/v2.json`: what the phone writes, the server and browser must read. */
internal val serverFixture: JSONObject by lazy { fixtureFile("v2.json") }

/** Broken blocks of [serverFixture]'s account, `fixtures/server/v2-invalid.json`, which every reader refuses. */
internal val invalidServerFixture: JSONObject by lazy { fixtureFile("v2-invalid.json") }

private fun fixtureFile(name: String) = JSONObject(
    generateSequence(File(System.getProperty("user.dir")).absoluteFile) { it.parentFile }
        .map { File(it, "fixtures/server/$name") }
        .first { it.isFile }
        .readText()
)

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

/** The server's ID of a test phone's device. */
internal const val DEVICE_ID = "6f1c2a9e-4b3d-4e8a-9f21-7c5d0b8e3a14"

/** What the browser does with a phone's status: the padded JSON, if [blockKey] opens it for server device [id]. */
internal fun openStatus(status: ByteArray, id: String, blockKey: ByteArray): ByteArray =
    Cipher.getInstance("AES/GCM/NoPadding").run {
        init(Cipher.DECRYPT_MODE, SecretKeySpec(blockKey, "AES"), GCMParameterSpec(128, status.copyOf(12)))
        updateAAD(Signed.frame(listOf("colota/device-status/v1".toByteArray(), id.toByteArray())))
        doFinal(status, 12, status.size - 12)
    }
