---
title: "Battery optimization"
description: "Built-in savings, tips and Android battery settings"
---

Settings and tips to reduce battery usage without losing GPS fixes.

## Built-in optimizations

- **Stationary detection**: When the device is still, [tracking profiles](/docs/guides/tracking-profiles) drop to a low-frequency heartbeat and [geofence motionless detection](/docs/guides/geofencing) stops GPS entirely; both resume on motion via the hardware sensor
- **Notification updates**: redrawn when the status text changes, otherwise at most once a minute while fixes arrive
- **Batch processing**: 50 items per batch, 10 concurrent network requests
- **Smart sync**: Only syncs when queue has items and network is available
- **Battery critical shutdown & auto-resume**: Stops tracking below 5% when unplugged (the dashboard shows "Tracking stopped" and a notification reads "Battery fell below 5% · resumes when charging"), then automatically resumes once you connect a charger or on the next reboot if already plugged in. A stop you triggered yourself is never auto-resumed

## Tips

1. **Increase GPS interval** - 5s to 30s saves significant battery
2. **Lower the positioning accuracy** - switch **Positioning accuracy** (Tracking & sync) to **Lower accuracy** to trade fix precision for battery; leave it on **High accuracy** when accuracy matters
3. **Enable accuracy filtering** - Reject poor GPS fixes to avoid unnecessary processing
4. **Use batch sync** instead of instant - Reduces network usage and wake-ups
5. **Create geofences** for home/work - Stops recording locations in known zones. Turn on **Turn GPS off on WiFi** to also stop GPS entirely when connected to your home network, or **Turn GPS off without movement** to stop GPS after sitting still for a set time
6. **Enable movement threshold** - 10-50m, skip stationary updates
7. **Disable battery optimization** for Colota in Android settings to prevent the OS from killing the service

## Android battery settings

For reliable background tracking, configure Android to not restrict Colota:

1. Go to **Android Settings › Apps › Colota › Battery**
2. Select **Unrestricted**
3. This prevents Android from killing the foreground service
