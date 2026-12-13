/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

package com.Colota.network

/** The sync conditions of Tracking & sync, which the tracking service and the places sync both follow. */
internal object SyncConditions {

    /** Whether the connection meets [condition]; [onSsid] says whether the phone is on the Wi-Fi network it names. */
    inline fun met(condition: String, network: NetworkMonitor, onSsid: () -> Boolean) =
        when (condition) {
            "wifi_any" -> network.isUnmeteredConnection()
            "wifi_ssid" -> onSsid()
            "vpn" -> network.isVpnConnected()
            else -> true
        }
}
