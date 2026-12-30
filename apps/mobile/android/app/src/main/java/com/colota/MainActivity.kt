/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

package com.Colota

import android.content.Intent
import android.content.res.Configuration
import android.os.Build
import android.os.Bundle
import android.util.Log
import android.view.MotionEvent
import com.facebook.react.ReactActivity
import com.facebook.react.ReactActivityDelegate
import com.facebook.react.defaults.DefaultNewArchitectureEntryPoint.fabricEnabled
import com.facebook.react.defaults.DefaultReactActivityDelegate
import com.facebook.react.modules.appearance.AppearanceModule
import com.facebook.react.uimanager.DisplayMetricsHolder

class MainActivity : ReactActivity() {

  override fun onCreate(savedInstanceState: Bundle?) {
    // Reopened from Recents, the activity gets the link that once started it, and RN would open that again.
    if (intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY != 0) intent.data = null
    // RN outlives this activity while tracking runs; give it the current theme before super.onCreate mounts the app.
    reactHost?.currentReactContext?.getNativeModule(AppearanceModule::class.java)?.onConfigurationChanged(this)
    super.onCreate(null)
    // The Recents switch of the recovery words page outlives the activity, and a new one never opens on that page.
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) setRecentsScreenshotEnabled(true)
    // RN takes display metrics from the phone's screen; use the screen this activity is on.
    DisplayMetricsHolder.initDisplayMetrics(this)
  }

  override fun onConfigurationChanged(newConfig: Configuration) {
    super.onConfigurationChanged(newConfig)
    DisplayMetricsHolder.initDisplayMetrics(this)
  }

  // RN ScrollView pointerIndex race: getY() on an invalidated pointer mid-gesture.
  override fun dispatchTouchEvent(ev: MotionEvent): Boolean = try {
    super.dispatchTouchEvent(ev)
  } catch (e: IllegalArgumentException) {
    if (e.message?.contains("pointerIndex", ignoreCase = true) == true) {
      Log.w("MainActivity", "Dropped MotionEvent (pointerIndex bug)", e)
      false
    } else throw e
  }

  override fun getMainComponentName(): String = "Colota"

  override fun createReactActivityDelegate(): ReactActivityDelegate =
      DefaultReactActivityDelegate(this, mainComponentName, fabricEnabled)
}
