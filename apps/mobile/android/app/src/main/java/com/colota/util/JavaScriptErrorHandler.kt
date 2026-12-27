/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */
package com.Colota.util

import com.facebook.react.bridge.UiThreadUtil
import com.facebook.react.common.JavascriptException

/**
 * A fatal JavaScript error closes the screen and leaves the process running. Tracking lives in the same process, and
 * Android doesn't restart it after a second crash within a minute.
 */
object JavaScriptErrorHandler {

    private const val TAG = "JavaScriptError"

    fun handle(error: Exception, closeScreen: () -> Unit) {
        if (error !is JavascriptException) throw error
        CrashReport.save(Thread.currentThread(), error, survived = true)
        AppLogger.e(TAG, "Fatal JavaScript error, closing the screen. The crash report has the details")
        // During a start the screen is only known on the UI thread.
        UiThreadUtil.runOnUiThread { closeScreen() }
    }
}
