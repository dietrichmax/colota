/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */
 
package com.Colota.bridge

import com.facebook.react.ReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.uimanager.ViewManager

/**
 * Exposes the [LocationServiceModule] to the React Native JS bridge.
 * Optimized for minimal overhead during app initialization.
 */
class LocationServicePackage : ReactPackage {

    /**
     * Registers the Native Modules provided by this package.
     * Stays on the legacy ReactPackage path: BaseReactPackage creates modules lazily, and
     * LocationServiceModule must hold the context before the service emits.
     */
    @Suppress("OVERRIDE_DEPRECATION")
    override fun createNativeModules(reactContext: ReactApplicationContext): List<NativeModule> {
        return listOf(
            LocationServiceModule(reactContext),
            MtlsBridgeModule(reactContext),
            ColotaServerModule(reactContext),
            BuildConfigModule(reactContext),
            BackupServiceModule(reactContext),
            ImportServiceModule(reactContext)
        )
    }

    /**
     * Registers any Custom View Managers (UI components). 
     * Since this is a background service package, we return an empty list.
     */
    override fun createViewManagers(reactContext: ReactApplicationContext): List<ViewManager<*, *>> {
        return emptyList()
    }
}