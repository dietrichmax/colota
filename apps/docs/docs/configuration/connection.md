---
title: "Connection"
description: "Endpoint, offline mode and retry behavior"
aliases:
  - /docs/configuration/server-settings/
---

Found under **Settings › Connection**. The Server card opens with a line that says what sync is doing now (Synced, Not synced yet, Sync failing with the server's own sentence, No network, No server, Offline mode), then the settings that produced it. The Server details card below it opens [Request format](./request-format), [Authentication](./authentication) and [Client certificate](./mtls), each row showing its stored value. How often Colota syncs, and over which networks, is set in [Tracking & sync](./tracking-sync).

{{< screenshots "ConnectionSettings|Connection" >}}

| Setting         | Description                  | Default         | Range  |
| --------------- | ---------------------------- | --------------- | ------ |
| Server endpoint | HTTP(S) URL of your server   | Empty (offline) | --     |
| Offline mode    | Disable all network activity | Disabled        | On/Off |

## Endpoint URL

Your server endpoint must accept HTTP or HTTPS requests (POST or GET depending on your HTTP method setting). The field's placeholder shows the shape the chosen backend template expects. Colota doesn't follow redirects, so enter the final address. The address is saved when you leave the field, not on every keystroke, and only when it passes: an address without `http://` or `https://` and a host is refused, and plain `http://` to a public host is refused with "http is refused for a public host. Use https." Plain `http://` to a private host (`192.168.x`, `10.x`, `172.16-31.x`, `100.64.x`, `localhost`) is saved with a warning that it is not encrypted and that on another network the same address, unless it is `localhost`, can be someone else's device, which would then receive your locations and credentials. To keep automatic uploads off other networks, set [Sync only on](./tracking-sync#sync-condition) to **Specific Wi-Fi network**, or to **VPN** if the server is reached through it, such as at its Tailscale address. **Sync now**, **Sync first** and **Test connection** send on any network. An address carrying a key in its query string is saved with a warning that the key is stored with settings, not encrypted, and included in setup links.

Certificates from a public CA work without setup. For a private CA or a self-signed certificate, import the certificate in the app under **Settings › Connection › Client certificate › Trusted server CA**. A CA installed in Android's own settings is not trusted. Servers that require client-certificate authentication (mTLS) are supported. See the [mTLS guide](./mtls) for setup.

On **Android 17+**, connecting to another device on the local network (everything above except `localhost`) requires the **ACCESS_LOCAL_NETWORK** permission. Colota requests this when you use **Test connection**. See [Permissions](/docs/development/permissions#local-network-access) for details.

**Test connection** sits under the field. It sends your latest recorded location to the address with your credentials, so it needs one recorded fix, and it is disabled with the reason until it has one or while the address does not pass. The result stays under the button until the next test or an edit: **Reachable** with the HTTP status and the time, or **Not reachable** with the status or "No response" and the server's own sentence. Test saves nothing itself; the field does, when you leave it.

### Multiple backends

Colota sends to a single endpoint. To forward locations to multiple services simultaneously (e.g. Dawarich + Home Assistant), use [colota-forwarder](../integrations/forwarder.md) - point Colota at the forwarder and configure each target in the forwarder's environment variables.

### URL variables

You can use template variables in your endpoint URL for hive-style partitioning or date-based routing. Variables are resolved per location using the location's timestamp, not the current wall clock time, so queued or delayed sends use the correct date.

| Variable     | Description              | Example      |
| ------------ | ------------------------ | ------------ |
| `%DATE`      | ISO date (YYYY-MM-DD)    | `2026-04-07` |
| `%YEAR`      | Four-digit year          | `2026`       |
| `%MONTH`     | Zero-padded month        | `04`         |
| `%DAY`       | Zero-padded day          | `07`         |
| `%TIMESTAMP` | Unix timestamp (seconds) | `1775692800` |

**Example:** `https://example.com/locations/%YEAR/%MONTH/%DAY` resolves to `https://example.com/locations/2026/04/07`.

This is useful for backends that organize data by date (e.g. S3 with hive partitioning).

## Offline mode

Enable **Offline mode** under **Settings › Connection** to use Colota as a standalone tracker without any server. Locations are recorded and stored locally on-device.

### Enabling offline mode

When you toggle offline mode on with unsent locations still in the queue, a dialog offers several options:

- **Sync first** - turn offline mode on and still upload the queued locations (only available if an endpoint is configured)
- **Keep in queue** - preserve queued locations for later sync when you disable offline mode
- **Cancel** - abort and stay in online mode

If no locations are queued, offline mode enables immediately.

### What changes in offline mode

The UI simplifies to remove sync-related elements that don't apply:

**Hidden in offline mode:**

- Server endpoint, Test connection and the Server details rows (Request format, Authentication, Client certificate); the sync state line and the Offline mode switch stay
- Sync interval, Sync only on (Any network / Wi-Fi or Ethernet / Specific Wi-Fi network / VPN)
- Queue statistics (Queued / Sent counts)
- Queue actions (Sync now, Delete queued locations, Delete synced locations)
- Queue info in the tracking notification, which reads "Offline mode" instead

**Still available in offline mode:**

- All tracking parameters (interval, movement threshold, accuracy)
- Tracking profiles and geofences
- Data export (CSV, GeoJSON, GPX, KML) - both manual and auto-export
- Database statistics (Total locations, Storage)
- Data cleanup (Delete older locations, Delete all locations, Compact database)

### Disabling offline mode

Toggle offline mode off in Settings to return to online mode. If you had an endpoint configured before, syncing resumes with your previous settings. Any locations that were kept in the queue will be sent on the next sync cycle.

## Retry behavior

A location counts as delivered only when your server responds with a `2xx` status - any other status or a network error is treated as a failure and retried. For custom endpoints, make sure your script or webhook returns `2xx` on success.

When sync attempts fail, Colota uses exponential backoff:

```text {title="Retry schedule"}
Attempt 1: Immediate
Attempt 2: +30s delay
Attempt 3: +60s delay (1 minute)
Attempt 4: +300s delay (5 minutes)
Attempt 5+: +900s delay (15 minutes)
```

Failed uploads stay in the queue and are retried indefinitely until they succeed. No data is ever dropped due to failed sync attempts. You can clear the queue manually in Settings › Data management if needed.

With a sync interval set, an upload that fails partway goes on after the same waits, but never later than the sync interval. This also applies to **Sync now** while tracking is on and the sync condition is met. After a [rate limit](/docs/api-reference#batch-sync-behavior) it goes on when that wait ends.

A new connection or a changed setting ends the wait, except after a rate limit, and starts the schedule again. An upload that was due while the phone was offline starts shortly after it reconnects, see [Sync interval](/docs/configuration/tracking-sync#sync-interval).
