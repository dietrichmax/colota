/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */
package com.Colota.util

import android.os.Build
import com.Colota.BuildConfig
import java.io.File
import java.io.Writer
import java.text.SimpleDateFormat
import java.util.Collections
import java.util.Date
import java.util.IdentityHashMap
import java.util.Locale

/** Keeps the last uncaught exception in app storage, also while file logging is off. Never sent anywhere. */
object CrashReport {

    private const val FILE_NAME = "last-crash.txt"
    private const val MAX_MESSAGE_CHARS = 4_000
    private const val MAX_FRAMES = 100
    private const val MAX_CAUSES = 10
    private const val HIDDEN = "[hidden]"

    // The order matters: a whole address or header value goes before the shorter patterns inside it.
    private val redactions = listOf(
        // Every scheme, because a colota://setup link carries credentials.
        Regex("[A-Za-z][A-Za-z0-9+.-]*://\\S+") to HIDDEN,
        Regex("([?&][\\w.-]+=)[^\\s&]+") to "$1$HIDDEN",
        // A rejected header value can hold a line break, so this one runs to the end of the message.
        Regex("(?is)\\b(Unexpected char .{0,200}?value:).*") to "$1 $HIDDEN",
        Regex("(?i)\\bvalue:.*") to "value: $HIDDEN",
        Regex("(?i)(authorization|password|passwd|secret|token|api[-_]?key)\\b[\"']?\\s*[:=].*") to "$1: $HIDDEN",
        Regex("(?i)\\b(bearer|basic)\\s+\\S+") to "$1 $HIDDEN",
        Regex("[\\w.+-]+@[\\w-]+\\.[\\w.-]+") to HIDDEN,
        // Letters and digits mixed, so class names such as IllegalStateException stay readable.
        Regex("\\b(?=[\\w+/=-]*\\d)(?=[\\w+/=-]*[A-Za-z])[\\w+/=-]{16,}") to HIDDEN,
        Regex("-?\\b\\d{1,3}\\.\\d{4,}") to HIDDEN
    )

    @Volatile
    private var dir: File? = null

    private var saved = false

    @Synchronized
    fun init(dir: File) {
        this.dir = dir
        saved = false
    }

    /**
     * Called while the process is dying, so it never throws. Other threads run on until Android ends
     * the process, and only the first saved crash counts.
     */
    @Synchronized
    fun save(thread: Thread, error: Throwable) {
        if (saved) return
        try {
            val target = File(dir ?: return, FILE_NAME)
            val temp = File(target.path + ".tmp")
            temp.bufferedWriter().use { write(it, thread, error) }
            // A failed write leaves the previous report whole.
            saved = temp.renameTo(target)
        } catch (_: Throwable) {
        }
    }

    fun file(): File? = dir?.let { File(it, FILE_NAME) }?.takeIf { it.length() > 0L }

    /** Epoch milliseconds, 0 without a report. */
    fun savedAt(): Long = file()?.lastModified() ?: 0L

    @Synchronized
    fun clear() {
        val dir = dir ?: return
        File(dir, FILE_NAME).delete()
        File(dir, "$FILE_NAME.tmp").delete()
    }

    internal fun redact(text: String): String =
        redactions.fold(text.take(MAX_MESSAGE_CHARS)) { result, (pattern, replacement) ->
            pattern.replace(result, replacement)
        }

    private fun write(out: Writer, thread: Thread, error: Throwable) {
        out.appendLine("=== Last crash ===")
        out.appendLine("Crashed: ${SimpleDateFormat("yyyy-MM-dd HH:mm:ss.SSS", Locale.US).format(Date())}")
        out.appendLine("App: ${BuildConfig.VERSION_NAME} (${BuildConfig.VERSION_CODE}) ${BuildConfig.FLAVOR}")
        out.appendLine("Android: ${Build.VERSION.RELEASE} (API ${Build.VERSION.SDK_INT})")
        out.appendLine("Thread: ${redact(thread.name)}")

        val seen = Collections.newSetFromMap(IdentityHashMap<Throwable, Boolean>())
        var current: Throwable? = error
        while (current != null && seen.size < MAX_CAUSES && seen.add(current)) {
            if (seen.size > 1) out.append("Caused by: ")
            out.append(current.javaClass.name)
            current.message?.let { out.append(": ").append(redact(it)) }
            out.appendLine()
            val frames = current.stackTrace
            for (i in 0 until minOf(frames.size, MAX_FRAMES)) out.appendLine("\tat ${frames[i]}")
            if (frames.size > MAX_FRAMES) out.appendLine("\t... ${frames.size - MAX_FRAMES} more")
            current = current.cause
        }
    }
}
