package com.Colota.sync.colota

import java.io.DataInputStream
import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import java.net.SocketException
import kotlin.concurrent.thread

/** A server on a free local port that answers each request's path and body with [handle]'s raw HTTP reply. */
internal class LocalServer(private val handle: (path: String, body: ByteArray) -> String) : AutoCloseable {

    private val socket = ServerSocket(0, 50, InetAddress.getByName("127.0.0.1"))
    val api = ColotaApi("http://127.0.0.1:${socket.localPort}", "device-token")

    init {
        thread(isDaemon = true) {
            while (!socket.isClosed) {
                val client = try { socket.accept() } catch (e: SocketException) { break }
                // A client that gave up must not end the server, or every later request waits out its timeout.
                runCatching { client.use(::serve) }
            }
        }
    }

    private fun serve(client: Socket) {
        val input = DataInputStream(client.getInputStream().buffered())
        fun line() = generateSequence { input.read().takeIf { it >= 0 } }.takeWhile { it != '\n'.code }
            .map { it.toChar() }.joinToString("").trimEnd('\r')
        val path = line().split(' ')[1]
        val headers = generateSequence { line().takeIf { it.isNotEmpty() } }
            .associate { it.substringBefore(':').lowercase() to it.substringAfter(':').trim() }
        val body = ByteArray(headers.getValue("content-length").toInt()).also { input.readFully(it) }
        client.getOutputStream().apply { write(handle(path, body).toByteArray()); flush() }
    }

    override fun close() = socket.close()

    companion object {
        fun reply(status: Int, body: String = "", headers: String = "") =
            "HTTP/1.1 $status Status\r\n${headers}Content-Length: ${body.toByteArray().size}\r\n" +
                "Connection: close\r\n\r\n$body"
    }
}
