package com.Colota.util

import android.app.Application
import com.Colota.data.DatabaseHelper
import io.mockk.*
import org.junit.After
import org.junit.Assert.*
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

class CrashReportTest {

    @get:Rule
    val tempFolder = TemporaryFolder()

    private lateinit var dir: File
    private val previousHandler = Thread.getDefaultUncaughtExceptionHandler()

    @Before
    fun setUp() {
        dir = tempFolder.newFolder("files")
        CrashReport.init(dir)
    }

    @After
    fun tearDown() {
        CrashReport.clear()
        Thread.setDefaultUncaughtExceptionHandler(previousHandler)
    }

    private fun report() = CrashReport.file()!!.readText()

    /** Init runs once per process, so a second call stands for the next launch. */
    private fun nextLaunch() = CrashReport.init(dir)

    @Test
    fun `save keeps the thread, the stack and every cause`() {
        val error = IllegalStateException("Unable to find parentView for tag 42", RuntimeException("inner"))

        CrashReport.save(Thread("map-thread"), error)

        val text = report()
        assertTrue(text.startsWith("=== Last crash ===\nCrashed: "))
        assertTrue(text.contains("\nApp: "))
        assertTrue(text.contains("Thread: map-thread"))
        assertTrue(text.contains("java.lang.IllegalStateException: Unable to find parentView for tag 42"))
        assertTrue(text.contains("Caused by: java.lang.RuntimeException: inner"))
        assertTrue(text.contains("\tat com.Colota.util.CrashReportTest."))
        assertTrue(CrashReport.savedAt() > 0L)
    }

    // The export must hold nothing secret, and a message can quote whatever the failing call was given.
    @Test
    fun `save hides secrets, addresses and coordinates in every message`() {
        val secrets = listOf(
            "failed for https://me:hunter2@my.server/api?key=abc",
            "no protocol: example/api?key=hunter2&x=1",
            "Unexpected char 0x0a at 7 in X-My-Header value: abcdefg\nhunter2",
            "{\"bearerToken\":\"hunter2\"}",
            "client_secret: hunter2",
            "access_token=hunter2",
            "bad link colota://setup?config=eyJwYXNzd29yZCI6Imh1bnRlcjIifQ",
            "Unexpected char 0x0a at 3 in X-My-Header value: hunter2",
            "Unexpected char 0x0a at 3 in Authorization value: Bearer hunter2",
            "Authorization: Basic aHVudGVyMg== hunter2",
            "{\"password\":\"hunter2 hunter2\"}",
            "api_key = hunter2",
            "sent with bearer hunter2",
            "unknown user hunter2@example.org",
            "rejected 9f86d081884c7d659a2feaa0c55ad015",
            "For input string: 52.520008,13.404954"
        )
        val leaks = listOf(
            "hunter2", "my.server", "eyJwYXNz", "aHVudGVy", "example.org", "9f86d081884c", "52.520008", "13.404954"
        )

        for (message in secrets) {
            nextLaunch()
            CrashReport.save(Thread("main"), RuntimeException("outer", Exception(message)))
            val text = report()
            leaks.forEach { assertFalse("'$it' leaked from: $message", text.contains(it)) }
            assertTrue(message, text.contains("[hidden]"))
        }
    }

    @Test
    fun `save hides an address in the thread name`() {
        CrashReport.save(Thread("OkHttp https://my.server/api"), RuntimeException())

        assertTrue(report().contains("Thread: OkHttp [hidden]"))
        assertFalse(report().contains("my.server"))
    }

    // React Native puts the JS stack into the message, so a rule must not take the lines after it.
    @Test
    fun `redact keeps the JS stack below a hidden value`() {
        val redacted = CrashReport.redact("Error: Invalid value: hunter2, stack:\nrender@1:2345\nopenTrip@1:6789")

        assertFalse(redacted.contains("hunter2"))
        assertTrue(redacted.contains("render@1:2345\nopenTrip@1:6789"))
    }

    @Test
    fun `redact keeps what names a bug`() {
        val messages = listOf(
            "Unable to find viewState for tag: [96] for addViewAt",
            "index=5 count=4",
            "com.facebook.react.views.view.ReactClippingViewManager cannot be cast to android.view.ViewGroup",
            "Failed to allocate a 33554448 byte allocation with 1048576 free bytes and 12MB until OOM"
        )

        messages.forEach { assertEquals(it, CrashReport.redact(it)) }
    }

    @Test
    fun `save stays small and ends when causes form a loop`() {
        val first = RuntimeException("x".repeat(1_000_000))
        val second = RuntimeException("second", first)
        first.initCause(second)
        first.stackTrace = Array(5_000) { StackTraceElement("com.example.Deep", "call", "Deep.kt", it) }

        CrashReport.save(Thread.currentThread(), first)

        val text = report()
        assertTrue("report has ${text.length} characters", text.length < 50_000)
        assertTrue(text.contains("\tat com.example.Deep.call(Deep.kt:0)"))
        assertTrue(text.contains("\t... 4900 more"))
        assertEquals(1, Regex("Caused by").findAll(text).count())
    }

    @Test
    fun `a crash after the next launch replaces the report and clear removes it`() {
        CrashReport.save(Thread.currentThread(), RuntimeException("first"))
        nextLaunch()
        CrashReport.save(Thread.currentThread(), RuntimeException("second"))

        assertFalse(report().contains("first"))
        assertTrue(report().contains("second"))

        CrashReport.clear()
        assertNull(CrashReport.file())
        assertEquals(0L, CrashReport.savedAt())
        assertEquals(emptyList<String>(), dir.list()!!.toList())
    }

    // Other threads keep running while Android handles the first crash, and their crashes are often its result.
    @Test
    fun `a second crash in the same process does not replace the first`() {
        CrashReport.save(Thread.currentThread(), RuntimeException("cause"))
        CrashReport.save(Thread("other"), RuntimeException("aftermath"))

        assertTrue(report().contains("cause"))
        assertFalse(report().contains("aftermath"))
    }

    @Test
    fun `a crash is saved after an earlier one in the same process could not be`() {
        val unsaveable = object : RuntimeException() {
            override val message: String get() = throw OutOfMemoryError()
        }

        CrashReport.save(Thread.currentThread(), unsaveable)
        CrashReport.save(Thread("other"), RuntimeException("aftermath"))

        assertTrue(report().contains("aftermath"))
    }

    @Test
    fun `a save that fails halfway keeps the previous report`() {
        CrashReport.save(Thread.currentThread(), RuntimeException("first"))
        nextLaunch()

        CrashReport.save(Thread.currentThread(), object : RuntimeException() {
            override val message: String get() = throw OutOfMemoryError()
        })

        assertTrue(report().contains("first"))
    }

    // Android's handler ends the process, so the report has to be on disk before it runs.
    @Test
    fun `the crash handler saves the report before the previous handler runs`() {
        var reportWhenCalled: String? = null
        Thread.setDefaultUncaughtExceptionHandler { _, _ -> reportWhenCalled = CrashReport.file()?.readText() }
        FileLoggerInitializer.installCrashHandler()

        Thread.getDefaultUncaughtExceptionHandler()!!
            .uncaughtException(Thread.currentThread(), RuntimeException("saved first"))

        assertTrue("no report yet when Android's handler ran", reportWhenCalled?.contains("saved first") == true)
    }

    // Without the previous handler a crashed app would hang.
    @Test
    fun `the previous handler runs even if saving the report and flushing the log fail`() {
        val passedOn = mutableListOf<Throwable>()
        Thread.setDefaultUncaughtExceptionHandler { _, error -> passedOn.add(error) }
        FileLoggerInitializer.installCrashHandler()
        CrashReport.init(File(tempFolder.newFile("not-a-folder"), "files"))
        mockkObject(AppFileLogger.Companion)
        val crash = RuntimeException("not saved")
        try {
            every { AppFileLogger.flushNow() } throws OutOfMemoryError()

            runCatching { Thread.getDefaultUncaughtExceptionHandler()!!.uncaughtException(Thread.currentThread(), crash) }
        } finally {
            unmockkObject(AppFileLogger.Companion)
        }

        assertNull(CrashReport.file())
        assertEquals(listOf<Throwable>(crash), passedOn)
    }

    @Test
    fun `starting the app turns crash saving on`() {
        val appDir = tempFolder.newFolder("app")
        val app = mockk<Application>(relaxed = true) { every { filesDir } returns appDir }
        val settingsRead = CountDownLatch(1)
        Thread.setDefaultUncaughtExceptionHandler { _, _ -> }
        mockkObject(AppFileLogger.Companion, DatabaseHelper.Companion)
        try {
            every { AppFileLogger.init(any()) } just Runs
            every { AppFileLogger.flushNow() } just Runs
            every { AppFileLogger.setEnabled(any()) } answers { settingsRead.countDown() }
            every { DatabaseHelper.getInstance(any()) } returns mockk(relaxed = true)

            FileLoggerInitializer.start(app)
            assertTrue("the settings thread did not finish", settingsRead.await(5, TimeUnit.SECONDS))
            Thread.getDefaultUncaughtExceptionHandler()!!
                .uncaughtException(Thread.currentThread(), RuntimeException("after start"))
        } finally {
            unmockkObject(AppFileLogger.Companion, DatabaseHelper.Companion)
        }

        assertTrue(File(appDir, "last-crash.txt").readText().contains("after start"))
    }
}
