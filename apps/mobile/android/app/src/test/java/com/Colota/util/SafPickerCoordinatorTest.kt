package com.Colota.util

import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Intent
import android.net.Uri
import android.os.Looper
import com.facebook.react.bridge.ActivityEventListener
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import io.mockk.Runs
import io.mockk.every
import io.mockk.just
import io.mockk.mockk
import io.mockk.mockkObject
import io.mockk.unmockkObject
import io.mockk.verify
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import org.junit.After
import org.junit.Assert.assertNotEquals
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

@RunWith(RobolectricTestRunner::class)
class SafPickerCoordinatorTest {

    private val uri = Uri.parse("content://files/1")
    private val scope = CoroutineScope(SupervisorJob())
    private val listeners = mutableListOf<ActivityEventListener>()
    private val requestCodes = mutableListOf<Int>()
    private val activity = activity()
    private var currentActivity: Activity? = activity
    private val context = mockk<ReactApplicationContext>(relaxed = true) {
        every { addActivityEventListener(any()) } answers { listeners += firstArg<ActivityEventListener>() }
        every { currentActivity } answers { this@SafPickerCoordinatorTest.currentActivity }
    }
    private val picker = SafPickerCoordinator(context, scope)

    private fun activity() = mockk<Activity>(relaxed = true) {
        every { startActivityForResult(any(), any()) } answers { requestCodes += secondArg<Int>() }
    }

    @Before
    fun setUp() {
        mockkObject(AppLogger)
        every { AppLogger.e(any(), any(), any()) } just Runs
    }

    @After
    fun tearDown() {
        scope.cancel()
        unmockkObject(AppLogger)
    }

    private fun promise() = mockk<Promise>(relaxed = true)

    private fun SafPickerCoordinator.pickUri(promise: Promise) =
        pickOpenDocument("*/*", null, promise, "E_CA_READ") { it.toString() }

    /** Android hands every result to every listener. */
    private fun answer(requestCode: Int, resultCode: Int = Activity.RESULT_OK) =
        listeners.forEach { it.onActivityResult(activity, requestCode, resultCode, Intent().setData(uri)) }

    @Test
    fun `a file picked for one module never answers another one's picker`() {
        val certificate = promise()
        val import = promise()
        picker.pickUri(certificate)
        SafPickerCoordinator(context, scope).pickUri(import)

        answer(requestCodes[1])

        verify(timeout = 5000) { import.resolve(uri.toString()) }
        assertNotEquals(requestCodes[0], requestCodes[1])
        verify(exactly = 0) { certificate.resolve(any()) }
    }

    @Test
    fun `a picker that fails to open says so and leaves the next one free`() {
        val failed = promise()
        val next = promise()
        every { activity.startActivityForResult(any(), any()) } throws ActivityNotFoundException()
        picker.pickUri(failed)
        every { activity.startActivityForResult(any(), any()) } answers { requestCodes += secondArg<Int>() }
        picker.pickUri(next)

        answer(requestCodes.single())

        verify { failed.reject("E_PICKER_LAUNCH", any<String>(), any<Throwable>()) }
        verify(timeout = 5000) { next.resolve(uri.toString()) }
    }

    @Test
    fun `a second tap opens no second picker and picks nothing`() {
        val first = promise()
        val second = promise()
        picker.pickUri(first)
        picker.pickUri(second)

        verify { second.resolve(null) }
        answer(requestCodes.single())
        verify(timeout = 5000) { first.resolve(uri.toString()) }
    }

    /** Tracking keeps the process alive, so the module still waits for a picker that went with the old activity. */
    @Test
    fun `an app reopened after a swipe under its picker can pick again`() {
        val lost = promise()
        val next = promise()
        picker.pickUri(lost)
        currentActivity = activity()
        picker.pickUri(next)

        answer(requestCodes.last())

        verify { lost.resolve(null) }
        verify(timeout = 5000) { next.resolve(uri.toString()) }
    }

    /** A certificate still loading from a cloud must not replace the one picked after it. */
    @Test
    fun `a new pick wins over one whose file is still being read`() {
        val slow = promise()
        val next = promise()
        val reading = CountDownLatch(1)
        val finish = CountDownLatch(1)
        val done = CountDownLatch(1)
        picker.pickOpenDocument("*/*", null, slow) {
            reading.countDown()
            finish.await(5, TimeUnit.SECONDS)
            done.countDown()
            "late"
        }
        answer(requestCodes.last())
        reading.await(5, TimeUnit.SECONDS)
        picker.pickUri(next)
        finish.countDown()
        done.await(5, TimeUnit.SECONDS)
        answer(requestCodes.last())

        verify(timeout = 5000) { next.resolve(uri.toString()) }
        verify { slow.resolve(null) }
        verify(exactly = 0) { slow.resolve("late") }
    }

    @Test
    fun `a cancelled picker resolves null without reading`() {
        val promise = promise()
        picker.pickOpenDocument("*/*", null, promise) { error("read a cancelled pick") }

        answer(requestCodes.single(), Activity.RESULT_CANCELED)

        verify { promise.resolve(null) }
    }

    /** A cloud file can take seconds to arrive, and Android ends an app whose main thread waits that long. */
    @Test
    fun `the picked file is read off the main thread`() {
        val promise = promise()
        picker.pickOpenDocument("*/*", null, promise) { Looper.myLooper() == Looper.getMainLooper() }

        answer(requestCodes.single())

        verify(timeout = 5000) { promise.resolve(false) }
    }

    @Test
    fun `an unreadable file rejects with the caller's code`() {
        val promise = promise()
        picker.pickOpenDocument("*/*", null, promise, "E_CA_READ") { throw java.io.IOException("gone") }

        answer(requestCodes.single())

        verify(timeout = 5000) { promise.reject("E_CA_READ", "gone", any<Throwable>()) }
    }

    /** Auto-export writes into the folder from the background, long after this start of the app. */
    @Test
    fun `a picked folder keeps its access after a restart`() {
        val promise = promise()
        picker.pickDirectory(promise)

        answer(requestCodes.single())

        val access = Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION
        verify(timeout = 5000) { promise.resolve(uri.toString()) }
        verify { context.contentResolver.takePersistableUriPermission(uri, access) }
    }
}
