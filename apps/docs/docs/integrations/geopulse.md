---
title: "GeoPulse"
description: "Setup, payload and geofence compatibility"
metaTitle: "Send Android location to GeoPulse"
metaDescription: "Set up Colota as the Android tracker for GeoPulse. Endpoint, login, payload format and geofence compatibility."
---

[GeoPulse](https://github.com/tess1o/geopulse) is a self-hosted location tracking and visualization platform.

## Setup

1. **Install GeoPulse** - follow the [GeoPulse documentation](https://tess1o.github.io/geopulse/docs/getting-started/introduction)
2. **Add a Colota location source** in GeoPulse under **Location Sources**
3. **Set a username and password** for the Colota source
4. **Fill in the card** with them:

{{< setup-card "geopulse" "password" >}}

### Set it up by hand

1. Go to **Settings › Connection › Request format** and select the **GeoPulse** template
2. Set the endpoint in **Settings › Connection**:
   ```text {title="Endpoint"}
   https://geopulse.yourdomain.com/api/colota
   ```
3. Go to **Settings › Connection › Authentication**, choose **Basic auth** and enter the username and password of the Colota source

## Payload format

The GeoPulse template uses Colota's default field names with no custom fields:

```json
{
  "lat": 51.495065,
  "lon": -0.043945,
  "acc": 12,
  "alt": 519,
  "vel": 0,
  "batt": 85,
  "bs": 2,
  "tst": 1704067200,
  "bear": 180.5
}
```

## Field mapping

| Colota Field | GeoPulse Field | Description           |
| ------------ | -------------- | --------------------- |
| `lat`        | `lat`          | Latitude              |
| `lon`        | `lon`          | Longitude             |
| `acc`        | `acc`          | GPS accuracy (meters) |
| `alt`        | `alt`          | Altitude (meters)     |
| `vel`        | `vel`          | Speed (m/s)           |
| `batt`       | `batt`         | Battery level (0-100) |
| `bs`         | `bs`           | Battery status        |
| `tst`        | `tst`          | Unix timestamp        |
| `bear`       | `bear`         | Bearing (degrees)     |

## Geofence compatibility

GeoPulse needs multiple points clustered at your arrival location to confirm a trip has ended there - a single point is indistinguishable from a brief stop at a traffic light. Colota handles this automatically: when you enter a pause zone, it keeps logging real GPS points for 3.5× your tracking interval before pausing, producing several arrival points for GeoPulse to finalize trip arrival.

Note: GeoPulse also supports OwnTracks as a location source. If you prefer, you can use the OwnTracks template with the endpoint `https://geopulse.yourdomain.com/api/owntracks` instead.

## Import your history

To bring your history from GeoPulse onto the phone, export it in GeoPulse's own format and import the ZIP. See [Getting a GeoPulse export](../guides/data-import.md#getting-a-geopulse-export).
