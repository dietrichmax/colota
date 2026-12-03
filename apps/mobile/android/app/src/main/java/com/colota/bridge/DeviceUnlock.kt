/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

package com.Colota.bridge

import android.app.Activity
import android.app.KeyguardManager
import android.content.Intent
import android.hardware.biometrics.BiometricManager
import android.hardware.biometrics.BiometricPrompt
import android.os.Build
import android.os.CancellationSignal
import androidx.annotation.RequiresApi
import com.facebook.react.bridge.BaseActivityEventListener
import com.facebook.react.bridge.ReactApplicationContext
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.util.concurrent.atomic.AtomicReference

/**
 * Asks the owner for a strong biometric or the screen lock, which opens the Keystore keys that need an unlock. Android
 * 11 and newer show the system's prompt; older versions the screen lock itself, since their prompt can't offer the PIN
 * beside a fingerprint.
 */
class DeviceUnlock(private val context: ReactApplicationContext) {

    companion object {
        private const val REQUEST = 9300
    }

    private val waiting = AtomicReference<CompletableDeferred<Boolean>?>(null)

    private val listener = object : BaseActivityEventListener() {
        override fun onActivityResult(activity: Activity, requestCode: Int, resultCode: Int, data: Intent?) {
            if (requestCode == REQUEST) waiting.getAndSet(null)?.complete(resultCode == Activity.RESULT_OK)
        }
    }

    init {
        context.addActivityEventListener(listener)
    }

    fun release() {
        context.removeActivityEventListener(listener)
        waiting.getAndSet(null)?.complete(false)
    }

    fun hasScreenLock(): Boolean = context.getSystemService(KeyguardManager::class.java).isDeviceSecure

    /** True once the owner confirmed, false when they cancelled or no screen is open to ask on. */
    suspend fun unlock(title: String): Boolean = withContext(Dispatchers.Main) {
        val activity = context.currentActivity ?: return@withContext false
        val answer = CompletableDeferred<Boolean>()
        if (!waiting.compareAndSet(null, answer)) return@withContext false
        val signal = CancellationSignal()
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                prompt(activity, title, signal, answer)
            } else {
                keyguard(activity, title)
            }
            answer.await()
        } finally {
            waiting.compareAndSet(answer, null)
            // A JS reload cancels the wait; the prompt would stay up and its answer go nowhere.
            if (!answer.isCompleted) signal.cancel()
        }
    }

    @RequiresApi(Build.VERSION_CODES.R)
    private fun prompt(
        activity: Activity,
        title: String,
        signal: CancellationSignal,
        answer: CompletableDeferred<Boolean>
    ) {
        val callback = object : BiometricPrompt.AuthenticationCallback() {
            override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult) {
                answer.complete(true)
            }

            override fun onAuthenticationError(errorCode: Int, errString: CharSequence) {
                answer.complete(false)
            }
        }
        BiometricPrompt.Builder(activity)
            .setTitle(title)
            .setAllowedAuthenticators(
                BiometricManager.Authenticators.BIOMETRIC_STRONG or BiometricManager.Authenticators.DEVICE_CREDENTIAL
            )
            .build()
            .authenticate(signal, activity.mainExecutor, callback)
    }

    private fun keyguard(activity: Activity, title: String) {
        @Suppress("DEPRECATION")
        val intent = activity.getSystemService(KeyguardManager::class.java).createConfirmDeviceCredentialIntent(title, null)
            ?: throw IllegalStateException("No screen lock")
        activity.startActivityForResult(intent, REQUEST)
    }
}
