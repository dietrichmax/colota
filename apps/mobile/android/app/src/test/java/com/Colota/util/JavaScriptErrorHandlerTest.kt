package com.Colota.util

import com.facebook.react.bridge.UiThreadUtil
import com.facebook.react.common.JavascriptException
import io.mockk.*
import org.junit.After
import org.junit.Assert.*
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class JavaScriptErrorHandlerTest {

    @get:Rule
    val tempFolder = TemporaryFolder()

    private val uiTasks = mutableListOf<Runnable>()
    private var closed = 0

    @Before
    fun setUp() {
        CrashReport.init(tempFolder.newFolder("files"))
        mockkObject(AppLogger)
        every { AppLogger.e(any(), any()) } just Runs
        mockkStatic(UiThreadUtil::class)
        every { UiThreadUtil.runOnUiThread(any()) } answers { uiTasks.add(firstArg()) }
    }

    @After
    fun tearDown() {
        CrashReport.clear()
        unmockkObject(AppLogger)
        unmockkStatic(UiThreadUtil::class)
    }

    private fun handle(error: Exception) = JavaScriptErrorHandler.handle(error) { closed++ }

    private fun report() = CrashReport.file()!!.readText()

    @Test
    fun `a JavaScript error is saved, logged and closes the screen without a throw, which would end tracking`() {
        handle(JavascriptException("Error: boom, stack:\nrun@5:460"))

        assertTrue(report().contains("Error: boom, stack:\nrun@5:460"))
        verify(exactly = 1) { AppLogger.e(any(), any()) }
        assertEquals("the screen may be unknown off the UI thread", 0, closed)
        uiTasks.forEach { it.run() }
        assertEquals(1, closed)
    }

    @Test
    fun `a crash after a survived JavaScript error replaces it in the report`() {
        handle(JavascriptException("Error: survived"))

        CrashReport.save(Thread.currentThread(), RuntimeException("ended the app"))

        assertTrue(report().contains("ended the app"))
    }

    @Test
    fun `a JavaScript error after the crash that ends the app keeps the crash in the report`() {
        CrashReport.save(Thread.currentThread(), RuntimeException("ended the app"))

        handle(JavascriptException("Error: later"))
        CrashReport.save(Thread.currentThread(), RuntimeException("last"))

        assertTrue(report().contains("ended the app"))
    }

    @Test
    fun `an error from native code still crashes the app`() {
        val error = IllegalStateException("native")

        assertSame(error, assertThrows(IllegalStateException::class.java) { handle(error) })
        assertTrue(uiTasks.isEmpty())
    }
}
