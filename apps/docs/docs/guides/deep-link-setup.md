---
title: "Deep link setup"
description: "Setup links and QR codes, the link generator and its parameters"
---

Configure Colota instantly using a `colota://setup` URL. Generate a link or QR code with your server settings and share it with users - no manual typing required.

## Link generator

Fill in the settings you want to configure. Only the fields you set will be included - everything else keeps its current value on the device, except that a new API template also brings its field names, custom fields and HTTP method. All processing happens in your browser - no data is sent to any server.

{{< deep-link-generator >}}

## Sharing from the app

You can also generate a setup link straight from an existing installation, without the browser generator. Open **Settings › Share setup**, tick which categories to include - Tracking, Sync, API, Geofences, Tracking profiles and Credentials - and tap **Share** to send the `colota://setup` link through any app.

{{< screenshots "ShareSetup|Share setup" >}}

Credentials are off by default. Enabling them puts your username, password, bearer token or custom headers into the link in plain text, so only share it over a trusted channel.

Geofences and tracking profiles can also be shared on their own from the [Geofences](geofencing.md#sharing-zones) and Tracking profiles screens.

## How it works

{{< screenshots "SetupImport|Import configuration" >}}

1. User taps the link or scans a QR code
2. Colota opens and shows a confirmation screen listing all settings that will be applied. The server address is shown in full with its host on a separate line. A link that replaces a configured server names the server it replaces.
3. Sensitive values (passwords, tokens) are masked in the preview
4. User taps **Apply Configuration** to save or **Cancel** to discard
5. Settings are persisted, a running tracking session restarts with them, and the app navigates to the Dashboard

## URL format

```text {title="Setup link"}
colota://setup?config=BASE64_ENCODED_JSON
```

The `config` parameter is a base64-encoded JSON object. Only include the settings you want to change - everything else keeps its current value. A new `apiTemplate` also sets that template's field names, custom fields and HTTP method.

## Parameter reference

| Parameter | Type | Description |
| --- | --- | --- |
| `endpoint` | string | Server URL to send location data to. A host written as `user@host` or containing a backslash rejects the whole link. `http://` works only for a server on your own network. If the host is public or its name does not resolve when you apply the link, nothing is applied. |
| `interval` | number | GPS polling interval in seconds (must be > 0) |
| `distance` | number | Minimum movement in meters before recording a new location |
| `syncInterval` | number | Batch sync interval in seconds (0 = instant) |
| `retryInterval` | number | Seconds added to the wait before the next upload attempt while points are queued (at least 1). Only used while `syncInterval` is 0. |
| `accuracyThreshold` | number | Discard locations less accurate than this (meters) |
| `filterInaccurateLocations` | boolean | Enable accuracy filtering |
| `accuracyMode` | string | Positioning accuracy: `high` (High accuracy, default) or `balanced` (Lower accuracy) |
| `isOfflineMode` | boolean | Store locally only, never sync |
| `syncCondition` | string | `any`, `wifi_any`, `wifi_ssid`, or `vpn` |
| `syncSsid` | string | Wi-Fi SSID to sync on (only used with `wifi_ssid`) |
| `apiTemplate` | string | `custom`, `dawarich`, `geopulse`, `overland`, `owntracks`, `phonetrack`, `reitti`, or `traccar`. Switching to a template other than `custom` also sets its field names, custom fields and HTTP method, as picking it in the app does. Naming the template already in use keeps them. The link's `fieldMap` and `customFields` replace the template's entries of the same name, and `httpMethod` replaces its method. |
| `httpMethod` | string | `POST` or `GET` |
| `dawarichMode` | string | `single` (OwnTracks endpoint) or `batch` (Overland endpoint). Only applies to `apiTemplate: dawarich`. |
| `overlandBatchSize` | number | Points per batch POST for Overland format (1-500, default 50). Used by `apiTemplate: overland` and `dawarich` + `batch`. |
| `sendInRegions` | boolean | Add `inregions`, the geofences a point is in, to every point. Needs `POST` or an Overland batch. |
| `sendTransitions` | boolean | Send an event each time the device enters or leaves a geofence. Needs `POST` or an Overland batch. |
| `fieldMap` | object | Custom field name mapping for the JSON payload |
| `customFields` | array | Static key-value pairs added to every payload |
| `auth.type` | string | `none`, `basic`, or `bearer` |
| `auth.username` | string | Username for Basic Auth |
| `auth.password` | string | Password for Basic Auth |
| `auth.bearerToken` | string | Token for Bearer Auth |
| `customHeaders` | object | Custom HTTP headers (e.g. Cloudflare Access) |
| `geofences` | array | Pause zone definitions (see [Geofences](#geofences)) |
| `profiles` | array | Tracking profile definitions (see [Tracking profiles](#tracking-profiles)) |

### Geofences

Each entry in the `geofences` array describes one pause zone. `name`, `lat`, `lon` and `radius` are required. Other fields fall back to safe defaults.

| Field                      | Type    | Default    | Description                                                  |
| -------------------------- | ------- | ---------- | ------------------------------------------------------------ |
| `name`                     | string  | (required) | Display name                                                 |
| `lat`                      | number  | (required) | Latitude in decimal degrees                                  |
| `lon`                      | number  | (required) | Longitude in decimal degrees                                 |
| `radius`                   | number  | (required) | Radius in meters, must be > 0                                |
| `pauseTracking`            | boolean | `false`    | Stop saving locations inside the zone                        |
| `pauseOnWifi`              | boolean | `false`    | Also stop GPS while connected to Wi-Fi or Ethernet           |
| `pauseOnMotionless`        | boolean | `false`    | Also stop GPS after no motion for `motionlessTimeoutMinutes` |
| `motionlessTimeoutMinutes` | number  | `10`       | Minutes of stillness before motionless pause kicks in        |
| `heartbeatEnabled`         | boolean | `false`    | Record a point at the zone center while paused               |
| `heartbeatIntervalMinutes` | number  | `15`       | Heartbeat interval in minutes                                |

Imported geofences are appended by default. The import confirmation screen has a "Replace zones with the same name" toggle: an incoming zone then overwrites the existing zone of its name, and any further zones of that name are deleted.

You can build links with geofences using the in-browser generator above, the Node.js or Python snippets below, or by sharing zones directly from the Geofences screen in the app (see the [Geofencing](geofencing.md#sharing-zones) guide).

### Tracking profiles

Each entry in the `profiles` array describes one [tracking profile](tracking-profiles.md). `name`, `interval`, `distance`, `syncInterval` and `condition` are required. Other fields fall back to safe defaults. `id` and `createdAt` are ignored on import - the receiving device always creates fresh rows.

| Field | Type | Default | Description |
| --- | --- | --- | --- |
| `name` | string | (required) | Display name |
| `interval` | number | (required) | GPS interval in seconds (must be >= 1) |
| `distance` | number | (required) | Movement threshold in meters |
| `syncInterval` | number | (required) | Sync interval in seconds (0 = instant) |
| `condition.type` | string | (required) | `charging`, `android_auto`, `bluetooth_device`, `wifi_any`, `wifi_ssid`, `speed_above`, `speed_below`, or `stationary` |
| `condition.ssid` | string | - | Required for `wifi_ssid`. Network name as shown in Wi-Fi settings |
| `condition.bluetoothAddress` | string | - | Required for `bluetooth_device`. The paired device's MAC address, e.g. `AA:BB:CC:DD:EE:FF` |
| `condition.bluetoothName` | string | - | Optional for `bluetooth_device`. Label shown in the app; matching uses the address only |
| `condition.speedThreshold` | number | - | Required for `speed_above` / `speed_below`. Speed in m/s (divide km/h by 3.6) |
| `priority` | number | `10` | Higher value wins when multiple profiles match |
| `activationDelay` | number | `0` (stationary: `60`) | Seconds the condition must keep matching before the profile is applied (0 = immediate). For `stationary`, how long the device must be still before activating |
| `deactivationDelay` | number | `60` (stationary: `0`) | Seconds to keep the profile active after the condition stops matching. Stationary resumes via the motion sensor instead |
| `accuracyThreshold` | number | - | Accuracy filter in meters while the profile is active. Omitted or not a positive number keeps the Tracking & sync filter |

Imported profiles are appended by default. The "Replace ... with the same name" toggle works for them as it does for geofences. A link with both shows one toggle for both.

You can build links with profiles using the in-browser generator above, the Node.js or Python snippets below, or by sharing profiles directly from the Tracking profiles screen in the app. The generator has no Bluetooth device condition, because the profile needs the device's address; share those profiles from the app.

## Generating links programmatically

### Using Node.js

```bash
node -e "
const config = {
  endpoint: 'https://my-server.com/api/locations',
  interval: 10,
  apiTemplate: 'owntracks',
  auth: { type: 'bearer', bearerToken: 'my-token' },
  geofences: [
    { name: 'Home', lat: 52.52, lon: 13.405, radius: 100, pauseTracking: true }
  ]
};
const encoded = Buffer.from(JSON.stringify(config)).toString('base64');
console.log('colota://setup?config=' + encoded);
"
```

### Using Python

```bash
python3 -c "
import json, base64
config = {'endpoint': 'https://my-server.com/api/locations', 'interval': 10}
encoded = base64.b64encode(json.dumps(config).encode()).decode()
print(f'colota://setup?config={encoded}')
"
```

## Security notes

- The configuration URL is not encrypted. Avoid putting sensitive tokens in QR codes displayed in public.
- All settings are shown to the user for confirmation before being applied.
- A link whose server address is rejected cannot be applied at all. The screen shows the reason and offers only **Go back**.
- Any app, web page or message can open a `colota://setup` link. Apply one only if you trust where it came from, and read the host under **Sends locations to** before applying.
