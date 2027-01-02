---
title: "Privacy Policy"
description: "What location data Colota stores on your phone, where it sends it and which permissions it uses."
search: false
---

**Last updated: January 1, 2027**

Colota ("the App") is a self-hosted GPS tracking application for Android, developed by Max Dietrich. This privacy policy explains what data the App collects, how it is used, and your rights regarding that data.

## Data Collection

### Location Data

The App collects the following location-related data when tracking is active:

- GPS coordinates (latitude, longitude)
- Altitude
- Speed
- Bearing (direction)
- Accuracy
- Timestamp

### Device Data

The App also collects:

- Battery level (0-100%)
- Battery status (charging, unplugged, full)

### Geofence Data

If you create pause zones (geofences), the App stores zone names, coordinates, radii and per-zone settings (enabled state, tracking pause, WiFi pause, motionless pause, motionless timeout, heartbeat enabled, heartbeat interval and entry/exit notifications) in the local database.

### Condition Monitoring

When tracking profiles are enabled, the App monitors charging state, car mode (Android Auto), Bluetooth device connections, GPS speed derived from location updates, and Wi-Fi connectivity to automatically switch tracking configurations. For a Bluetooth device profile the App reads the list of paired devices while you pick one, and stores the picked device's name and address in the local profile database; which devices are connected is checked on the device only and is not stored. For a named-network profile the App reads the connected network's name when the connection changes; the name you configure for the profile is stored in the local profile database, while the detected state itself is transient and is not stored. The name of the currently active pause zone is persisted across service restarts to maintain continuity but is cleared when the zone is exited.

### Sensor Data

When motionless pause is enabled for a geofence zone or a stationary tracking profile is active, the App reads the device's accelerometer (in low-power batched mode) and significant motion sensor to detect motion. Raw sensor values are processed in real time on-device and are never stored or transmitted.

### Network State

When WiFi pause is enabled for a geofence zone, the App monitors whether the device is connected to an unmetered network (WiFi or Ethernet). That check looks only at the connection type - no network names or IP addresses are collected or stored by it. If you configure a tracking profile for a named Wi-Fi network, the network name you enter is stored in the local profile database and used to match the current connection; it is shared only if you share that profile.

All data is stored **locally on your device** and is never sent anywhere unless you configure a server. The App does not collect personal identifiers, advertising IDs, device identifiers (IMEI, serial number), usage analytics, or telemetry. It never sends crash reports automatically.

## Data Storage

Collected data is stored in a local SQLite database on your device. The data is not accessible to other apps. The App checks available device storage before downloading offline map packs.

If you configure auto-export, the App will write export files (CSV, GeoJSON, GPX, or KML) to a directory you select on your device. If you pick a cloud-synced folder, those files leave your device through that provider.

To enforce the file-retention limit you configure, the App also deletes export files from that directory. It only ever deletes files whose names match its own export naming pattern; other files and subfolders in the directory are left untouched.

The export file name is configurable and may include a `{device}` placeholder, which inserts your device model (for example `Pixel7`). If you use it and the directory is cloud-synced, your device model is visible to that provider and to anyone with access to the folder. It is not included unless you add the placeholder.

If you enable persistent file logging in Logging -> File, the App writes diagnostic log entries (which may include location coordinates and other sensitive information) to a private file in app storage. The file is removed when the App is uninstalled. Logs are never sent automatically; sharing them requires explicit user action via the "Export log file..." flow.

If the App crashes, it saves the details of the last crash to a private file in app storage, even when file logging is off. The file contains the time, the app and Android version, the thread name, the error message and the code location. The App hides full web addresses, email addresses, login details and coordinates it recognises before saving. Some sensitive information may remain, such as server names, IP addresses or coordinates. A new crash replaces the file. You can delete it with "Delete the log file" under Settings > Logging, and it is removed when the App is uninstalled. It is never sent automatically. It is included only when you save the log file yourself.

Authentication credentials (if configured) are encrypted.

### Importing Data

You can import location history from external files (GeoJSON, Google Timeline, GPX, KML, CSV or a Dawarich or GeoPulse export) into the local database. The file is read from a location you select via the Android document picker; nothing leaves your device during import. If you switch on "Also queue for upload", imported rows are enqueued for replication to your sync backend like any other location data.

### Client Certificates and Trusted CAs

If you configure mTLS, the client certificate's private key is stored in the Android OS KeyStore. The PKCS12 password is used once during import and discarded. If you pick a certificate from Android's device certificate list instead, only a reference is stored; the key never enters the app process.

The Trusted Server CA (for self-signed or private-CA servers) is the server's public certificate only and contains no private key.

### Encrypted Backups

You can create a password-encrypted backup containing your location history, geofences, settings and authentication credentials. The password is never stored; if you lose it, the backup cannot be recovered, and a weak password weakens the protection.

Backups are written to a destination you choose via the Android file picker. If you pick a cloud-synced folder, the encrypted file leaves your device through that provider.

Restoring a backup overwrites the current database and credentials.

The App supports configuration via `colota://setup` deep links. These links can include server endpoints and authentication credentials. You must explicitly confirm before any configuration is applied. Only open setup links from sources you trust.

You can also generate a setup link to share your own configuration (Settings -> Share Setup). Credentials are excluded by default; if you choose to include them they appear in the link in plain text, so only share it over a trusted channel.

## Data Transmission

The App **only transmits data to a server endpoint that you configure**. No data is sent anywhere by default.

- Data is sent via HTTPS (HTTP is only allowed for local/private network addresses). Self-signed or private-CA TLS certificates are supported by importing the CA in the in-app mTLS Settings (Trusted Server CA). Trust is scoped to Colota only
- If you pair the App with a Colota Server, it uploads your history there, encrypted on your device
- If you share a live link, the App uploads the points it records while the link runs, encrypted with a key that only the link carries. Anyone you give the link to can see them until it ends
- The **Test connection** button sends a request to your configured endpoint to verify it works. These requests go only to your own server
- No analytics, tracking pixels, or advertising networks are used
- No data is shared with the developer, advertisers or analytics providers

## Data Sharing

Colota does not share your data with anyone. The only data transmission occurs to a server you configure or a Colota Server you pair with, if you choose to.

## Third-Party Services

### Google Play

The GMS variant of the App is distributed via Google Play, which may collect data according to [Google's Privacy Policy](https://policies.google.com/privacy). This is outside the App's control. The FOSS variant is available on F-Droid, IzzyOnDroid and GitHub Releases with no Google dependency.

### Map Tiles (maps.mxd.codes)

The App displays maps using a self-hosted tile server at [maps.mxd.codes](https://maps.mxd.codes), operated by the developer on a VPS provided by [netcup](https://www.netcup.de). No CDN, proxy or other external service (e.g. Cloudflare) sits in front of the server. When the map is visible or offline map packs are downloaded, your device makes requests to this server to fetch vector tiles. Downloaded tiles are cached in the app's local database for offline use. Requests identify the App by name and version (for example `Colota/1.14.0`) so that app traffic can be told apart from unknown bulk callers when logging is switched on. No device, install or user identifier is sent, and the value is the same for every install of a given version. Access logging is disabled for all requests by default. Logging may be enabled temporarily to investigate abuse or operational issues. No cookies or tracking are used. A custom tile server URL can be configured in Settings and receives the same requests. See the [tile server guide](/docs/guides/tile-server) for more details.

If you pair the App with a Colota Server whose admin added map layers, you can show one of them on the Dashboard, in History and in Trip detail. The App loads a layer only once you pick it. Your device then requests its tiles from the layer's provider, which sees your IP address, the map areas you view and the App's name and version, but not the address of your Colota Server. The fonts for place names on aerial images and other image maps still come from the tile server of your basemap.

The web interface of Colota Server shows maps from the same tile server unless an admin of that server set another one or added map layers. The tile server of the map you view then receives these requests instead. Your browser loads the tiles, fonts and map icons from it directly, so these requests carry your IP address, the address of your Colota Server and the map areas you view. If you switch on hillshade or 3D terrain, your browser also loads elevation data for these areas from maps.mxd.codes. With another basemap you can only do that if an admin allowed it. The same logging rules apply to maps.mxd.codes. It gets the elevation data from [Mapterhorn](https://mapterhorn.com), which doesn't see your IP address.

### Photos from Immich

The web interface of Colota Server can show your own photos from an Immich server that an admin of that Colota Server connected. This is off until you enter an API key from your Immich account. Your browser then asks for the photos of the months you look at, and Colota Server passes these requests and your key on to that Immich server. The photos, their times and locations pass through Colota Server on the way back. If you upload a photo, your browser sends it through Colota Server to that Immich server. A photo without a location gets one from your history or from the place you add it to, unless you switch that off in the settings. Colota Server stores the key and the lists of photos you hide or add to places encrypted by your browser, and neither stores nor logs the photos. The App itself does not contact Immich.

### Update check of Colota Server (colota.app)

A Colota Server asks `colota.app` when it starts and then once a day for its newest version, so its admins can see when there is an update. The request carries no version, account, location or address of the web interface. GitHub hosts `colota.app` and sees the IP address of the server, see [GitHub's Privacy Statement](https://docs.github.com/en/site-policy/privacy-policies/github-general-privacy-statement). An admin can switch the check off under Settings -> Updates. The App itself does not make this request.

### No Other Third Parties

The App contains no third-party SDKs, analytics tools, advertising frameworks, or cloud services.

## Data Retention

Location data remains on your device until you delete it. You can:

- Export data in CSV, GeoJSON, GPX, or KML format
- Delete sent history
- Delete data older than a specified number of days
- Clear all data from the database

## Your Rights

Since all data is stored locally on your device, you have full control:

- **Access**: View all data in the app's Data Management screen
- **Export**: Export your data at any time in multiple formats
- **Delete**: Delete any or all data at any time
- **Portability**: Export your data freely, including as a full encrypted backup for device-to-device transfer
- **Import**: Bring location history from other apps or backups via file import (GeoJSON, Google Timeline, GPX, KML, CSV or a Dawarich or GeoPulse export)

## Permissions

| Permission                        | Purpose                                                 |
| --------------------------------- | ------------------------------------------------------- |
| Location (Precise)                | GPS tracking                                            |
| Location (Approximate)            | Required alongside precise location on Android          |
| Background Location (Android 10+) | Tracking while the app is not in the foreground         |
| Foreground Service                | Background tracking with notification                   |
| Foreground Service (Location)     | Location access while tracking in the background        |
| Foreground Service (Data Sync)    | Auto-export background processing                       |
| Notification (Android 13+)        | Foreground service notification                         |
| Boot Completed                    | Auto-start tracking after device reboot                 |
| Internet                          | Server sync and map tile loading                        |
| Network State                     | Sync condition checks and WiFi pause in geofence zones  |
| Wi-Fi State                       | SSID detection for sync and tracking-profile conditions |
| Local Network (Android 17+)       | Required for sync to servers on the local network       |
| Nearby Devices (Android 12+)      | Bluetooth device condition for tracking profiles        |
| Bluetooth (Android 11 and lower)  | Bluetooth device condition for tracking profiles        |
| Battery Optimization Exemption    | Optional, prevents system from restricting the app      |

## Children's Privacy

The App is not directed at children under 13. We do not knowingly collect data from children.

## Open Source

Colota is open source under the [AGPL-3.0 license](https://github.com/dietrichmax/colota). You can review the complete source code to verify these privacy practices.

## Changes to This Policy

We may update this privacy policy from time to time. Changes will be posted on this page with an updated revision date.

## Contact

For questions about this privacy policy, write to [colota@mxd.codes](mailto:colota@mxd.codes) or open an [issue on GitHub](https://github.com/dietrichmax/colota/issues).
