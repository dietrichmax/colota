---
title: "Android permissions"
description: "Every Android permission and why Colota asks for it"
---

These are the permissions Colota uses and why. None are related to analytics, advertising, or data collection.

## Permission overview

| Permission                     | Required    | Why                                                                   |
| ------------------------------ | ----------- | --------------------------------------------------------------------- |
| Fine Location                  | Yes         | GPS-based location tracking                                           |
| Coarse Location                | Yes         | Network-based location fallback                                       |
| Background Location            | Yes         | Track while app is in the background                                  |
| Foreground Service             | Yes         | Required by Android for background services                           |
| Foreground Service (Data Sync) | Yes         | Auto-export background processing                                     |
| Internet                       | Yes         | Send locations to your server                                         |
| Network State                  | Yes         | Check connectivity before syncing                                     |
| Wi-Fi State                    | Yes         | Detect current SSID for sync condition filtering                      |
| Boot Completed                 | Yes         | Auto-restart tracking after device reboot                             |
| Notifications                  | Optional    | Show the tracking notification (Android 13+)                          |
| Local Network Access           | Android 17+ | Access local network servers (self-hosted)                            |
| Nearby Devices                 | Optional    | Bluetooth device condition in tracking profiles (Android 12+)         |
| Bluetooth                      | Optional    | Bluetooth device condition on Android 11 and lower                    |
| Battery Optimization Exemption | Optional    | Prevent Android from killing the tracking service                     |
| Wake Lock                      | Yes         | Briefly wake the CPU for the stationary heartbeat and background jobs |

## Permission request flow

When you start tracking for the first time, Colota requests permissions in sequence:

1. **Fine Location** - Required to access GPS hardware
2. **Background Location** (Android 10+) - Appears as a separate dialog asking to "Allow all the time"
3. **Notification Permission** (Android 13+) - Shows the tracking notification
4. **Battery Optimization Exemption** - Optional dialog to prevent the system from restricting the app

Only the two location permissions are required. The app requests nothing until you tap **Start tracking**, or **Grant** on the Dashboard.

The **Local Network Permission** (Android 17+) is not part of this sequence. It is requested separately when you use **Test connection** with a local/private server endpoint.

The **Nearby Devices** permission (Android 12+) is not part of the sequence either. The device list of the **Bluetooth device** condition asks for it.

## Detailed explanations

### Location permissions

```text {title="Permissions"}
android.permission.ACCESS_FINE_LOCATION
android.permission.ACCESS_COARSE_LOCATION
android.permission.ACCESS_BACKGROUND_LOCATION
```

**Fine Location** provides GPS-level accuracy (typically 3-10 meters). **Coarse Location** is declared as a fallback but fine location is always preferred. **Background Location** allows the foreground service to continue receiving GPS updates when the app is not in the foreground.

### Foreground service

```text {title="Permissions"}
android.permission.FOREGROUND_SERVICE
android.permission.FOREGROUND_SERVICE_LOCATION
android.permission.FOREGROUND_SERVICE_DATA_SYNC
```

Android requires apps to declare a foreground service with a persistent notification to run in the background. The `FOREGROUND_SERVICE_LOCATION` type specifically indicates the service accesses location data. This is what keeps the tracking notification visible. The `FOREGROUND_SERVICE_DATA_SYNC` type is used by the auto-export WorkManager service for scheduled background exports. The encrypted backup/restore service uses the `shortService` type, which needs no permission of its own.

### Network

```text {title="Permissions"}
android.permission.INTERNET
android.permission.ACCESS_NETWORK_STATE
android.permission.ACCESS_WIFI_STATE
```

**Internet** is needed to POST location data to your configured server endpoint. **Network State** lets the app check for connectivity before attempting to sync, avoiding unnecessary failures. **Wi-Fi State** is used to read the current Wi-Fi SSID when the sync condition is set to a specific network.

### Boot completed

```text {title="Permission"}
android.permission.RECEIVE_BOOT_COMPLETED
```

If tracking was active when the device was powered off, Colota automatically restarts the foreground service after boot. This is handled by `LocationBootReceiver`.

### Notifications

```text {title="Permission"}
android.permission.POST_NOTIFICATIONS
```

On Android 13 and later, apps need this permission before they can show notifications. Colota asks for it but does not require it - tracking runs either way. Denying it hides the tracking notification, so you lose the live status and the tap-to-resume alert when Android kills tracking.

### Local network access

```text {title="Permission"}
android.permission.ACCESS_LOCAL_NETWORK
```

Starting with Android 17, apps need this permission to connect to devices on the local network. Colota requests it when you use **Test connection** with a private/local endpoint - this includes IP addresses (e.g. `192.168.x.x`, `10.x.x.x`, `172.16-31.x.x`, `100.64.x.x`) and hostnames that resolve to private IPs via DNS (e.g. `server.local`). Loopback addresses (`localhost` / `127.0.0.1`) do not require this permission. If your server is a public HTTPS endpoint, this permission is never requested.

> [!NOTE] Android 16
>
> On some Android 16 devices, local network access may be enforced early via security patches. In this case, Android uses the **Nearby Wi-Fi Devices** (`NEARBY_WIFI_DEVICES`) permission instead. If your local server is unreachable on Android 16, go to **Android Settings › Apps › Colota › Permissions** and enable **Nearby devices** manually.

### Nearby devices

```text {title="Permissions"}
android.permission.BLUETOOTH_CONNECT
android.permission.BLUETOOTH
```

Only the **Bluetooth device** condition in tracking profiles uses it. On Android 12 and later, **Nearby devices** (`BLUETOOTH_CONNECT`) lets Colota list your paired devices and see when one connects or disconnects. Colota does not scan for devices or connect to any. On Android 11 and lower the older `BLUETOOTH` permission does the same and is granted at install. Without it the condition never matches.

### Battery optimization

```text {title="Permission"}
android.permission.REQUEST_IGNORE_BATTERY_OPTIMIZATIONS
```

This allows Colota to show the system dialog asking to exempt the app from battery optimization (Doze mode). When exempted, Android is less likely to kill the tracking service during idle periods. This is optional - tracking works without it, but may be less reliable on some devices.

### Wake lock

```text {title="Permission"}
android.permission.WAKE_LOCK
```

Lets Colota briefly hold the CPU awake when a heartbeat alarm fires during Doze. The stationary-profile heartbeat holds it while it acquires a location fix, and the geofence heartbeat while it writes and sends the zone-center point. It is also used internally by WorkManager for auto-export and battery-recovery jobs. Android grants this permission automatically and it gives no access to personal data.

## Revoking permissions

You can revoke any permission at any time through Android Settings › Apps › Colota › Permissions. Revoking the location permission stops the tracking service. Colota then turns tracking off and notifies you, right away when Android restarts the service and otherwise usually within 15 to 30 minutes, or turns it off when you open the app before that. Other permissions can be toggled without affecting the core tracking functionality.
