package com.Colota.colotaserver

import java.io.DataInputStream
import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import java.net.SocketException
import kotlin.concurrent.thread

/** A server on a free local port that answers each request with [handle]'s raw HTTP reply. */
internal class LocalServer(private val handle: (Request) -> String) : AutoCloseable {

    /** [target] is the path with its query, [headers] are keyed in lower case. */
    class Request(val method: String, val target: String, val headers: Map<String, String>, val body: ByteArray)

    private val socket = ServerSocket(0, 50, InetAddress.getByName("127.0.0.1"))
    val url = "http://127.0.0.1:${socket.localPort}"
    val api = ColotaApi(url, "device-token")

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
        val (method, target) = line().split(' ')
        val headers = generateSequence { line().takeIf { it.isNotEmpty() } }
            .associate { it.substringBefore(':').lowercase() to it.substringAfter(':').trim() }
        val body = ByteArray(headers["content-length"]?.toInt() ?: 0).also { input.readFully(it) }
        val reply = handle(Request(method, target, headers, body))
        client.getOutputStream().apply { write(reply.toByteArray()); flush() }
    }

    override fun close() = socket.close()

    companion object {
        const val PROBLEM = "Content-Type: application/problem+json\r\n"

        fun reply(status: Int, body: String = "", headers: String = "") =
            "HTTP/1.1 $status Status\r\n${headers}Content-Length: ${body.toByteArray().size}\r\n" +
                "Connection: close\r\n\r\n$body"
    }
}
