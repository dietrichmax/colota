/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

package com.Colota.util

import android.app.Activity
import android.content.Intent
import android.net.Uri
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.BaseActivityEventListener
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import java.lang.ref.WeakReference
import java.util.concurrent.atomic.AtomicInteger
import java.util.concurrent.atomic.AtomicReference

/** Android's file and folder pickers for a bridge module. One pick at a time per instance; a cancelled one resolves null. */
class SafPickerCoordinator(
    private val reactContext: ReactApplicationContext,
    private val scope: CoroutineScope,
) {
    companion object {
        private const val TAG = "SafPickerCoordinator"

        /** One count for all instances, because every listener hears every result. Stays above DeviceUnlock's code. */
        private val nextRequestCode = AtomicInteger(9400)
    }

    private class PendingPick(
        activity: Activity,
        val promise: Promise,
        val errorCode: String,
        val read: (Uri) -> Any?,
    ) {
        val activity = WeakReference(activity)
        val requestCode = nextRequestCode.getAndIncrement()
    }

    private val pending = AtomicReference<PendingPick?>(null)

    private val activityEventListener = object : BaseActivityEventListener() {
        override fun onActivityResult(activity: Activity, requestCode: Int, resultCode: Int, data: Intent?) {
            val pick = pending.get()
            if (pick?.requestCode != requestCode) return
            val uri = data?.data
            if (resultCode != Activity.RESULT_OK || uri == null) {
                if (pending.compareAndSet(pick, null)) pick.promise.resolve(null)
                return
            }
            // The picker has closed, so a new pick may replace this one while its file is still being read.
            pick.activity.clear()
            // A cloud provider can go to the network for any read, so none runs on the main thread.
            scope.launch(Dispatchers.IO) {
                try {
                    val result = pick.read(uri)
                    if (pending.compareAndSet(pick, null)) pick.promise.resolve(result)
                } catch (e: Exception) {
                    AppLogger.e(TAG, "Failed to read the picked file (${pick.errorCode})", e)
                    if (pending.compareAndSet(pick, null)) pick.promise.reject(pick.errorCode, e.message ?: "Failed to read file", e)
                }
            }
        }
    }

    init {
        reactContext.addActivityEventListener(activityEventListener)
    }

    fun dispose() {
        reactContext.removeActivityEventListener(activityEventListener)
    }

    /** Resolves with the URI of the new, empty file. */
    fun pickCreateDocument(mime: String, defaultName: String, promise: Promise) {
        val intent = Intent(Intent.ACTION_CREATE_DOCUMENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            type = mime
            putExtra(Intent.EXTRA_TITLE, defaultName)
        }
        launchPicker(intent, promise) { it.toString() }
    }

    /** Resolves with what [read] makes of the picked file; by default its URI and display name. */
    fun pickOpenDocument(
        mime: String,
        extraMimes: Array<String>?,
        promise: Promise,
        errorCode: String = "E_PICKER_READ",
        read: (Uri) -> Any? = ::describe,
    ) {
        val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            type = mime
            if (extraMimes != null) putExtra(Intent.EXTRA_MIME_TYPES, extraMimes)
        }
        launchPicker(intent, promise, errorCode, read)
    }

    /** Resolves with the URI of the picked folder, which stays readable and writable after a restart. */
    fun pickDirectory(promise: Promise) {
        val access = Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION
        val intent = Intent(Intent.ACTION_OPEN_DOCUMENT_TREE)
            .addFlags(access or Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION)
        launchPicker(intent, promise) { uri ->
            reactContext.contentResolver.takePersistableUriPermission(uri, access)
            uri.toString()
        }
    }

    private fun describe(uri: Uri): Any = Arguments.createMap().apply {
        putString("uri", uri.toString())
        putString("displayName", reactContext.contentResolver.queryDisplayName(uri))
    }

    private fun launchPicker(
        intent: Intent,
        promise: Promise,
        errorCode: String = "E_PICKER_READ",
        read: (Uri) -> Any?,
    ) {
        val activity = reactContext.currentActivity
        if (activity == null) {
            promise.reject("E_NO_ACTIVITY", "No current activity")
            return
        }
        val pick = PendingPick(activity, promise, errorCode, read)
        val previous = pending.get()
        // A second tap picks nothing. An app swiped away under its picker gets no result, so a new activity takes over.
        if (previous?.activity?.get() === activity || !pending.compareAndSet(previous, pick)) {
            promise.resolve(null)
            return
        }
        previous?.promise?.resolve(null)
        try {
            activity.startActivityForResult(intent, pick.requestCode)
        } catch (e: Exception) {
            pending.compareAndSet(pick, null)
            AppLogger.e(TAG, "Failed to open the picker", e)
            promise.reject("E_PICKER_LAUNCH", e.message ?: "Failed to open the picker", e)
        }
    }
}
