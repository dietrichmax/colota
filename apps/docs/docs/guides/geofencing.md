---
title: "Geofencing"
description: "Pause zones, turning GPS off, sharing and zone reports"
---

Create zones where location recording stops automatically. These "pause zones" stop saving locations at places you visit often. GPS keeps running to notice when you leave, unless you turn it off on WiFi or without movement.

## Use cases

- **Home** - Don't track when at home
- **Work** - Stop recording during work hours
- **Frequent locations** - Save battery in places you visit often, with GPS turned off on WiFi or without movement

## Setup

1. Go to the **Geofences** tab
2. Tap **+** in the top bar
3. Tap a point on the map. The locate button places the zone at your position, or at your last known one while tracking is off
4. Tap **Use this location**
5. Give the zone a name no other zone has and set its radius, with the buttons or by typing
6. Set what happens in the zone, then tap **Save geofence**

On the map the dot is your phone and the cross is the center of the zone. Your other zones are shown too.

Tap any zone in the list, or its circle on the map, to reopen the editor. Every field can be changed there. Each row says whether the zone is recorded and when GPS turns off there. Zones that stop recording have a pause sign in the list. The zone you are paused in reads **Paused here** and is orange, on the map too. Where pause zones overlap, the one created first applies.

In the editor, tap the map or **Change location** to move the zone. Going back with unsaved changes asks first.

{{< screenshots "Geofences|Geofences" "GeofenceEditor|Geofence editor" >}}

## Zone options

Each geofence has its own settings.

### Recording

**Don't record in zone** stops saving new locations while you are inside the zone. It is on for a new zone. GPS keeps running to detect when you leave, so this alone saves little battery.

Syncing is not paused. Anything already queued keeps uploading under your normal sync rules, and entering a zone flushes the queue so your backend sees the arrival.

The options below only show while this is on. Their values are kept while it is off.

### GPS while paused

**Turn GPS off on WiFi** stops GPS entirely while the phone is connected to an unmetered network (home WiFi, Ethernet). GPS resumes automatically when the connection is lost.

**Turn GPS off without movement** stops GPS after the device has been still for the configured time (default 1 minute, minimum 1 minute). Stillness is detected automatically via the accelerometer; any motion above the detection threshold resets the timer. GPS resumes within seconds when the device moves again. Useful for users who put their phone in airplane mode at night or sit still for long periods.

When both are on, GPS only resumes when **both** conditions clear - WiFi must be disconnected **and** motion must be detected. Either condition alone is not enough to resume.

### Stationary heartbeat

**Stationary heartbeat** records a point at the geofence center at a set interval while paused inside the zone, as a synthetic fix that does not wake GPS. Your backend sees that the device is still there.

The point is always saved on the device, including in offline mode and when the server is unreachable. Sending it is separate: it goes out under your normal sync rules, so a Wi-Fi-only or SSID condition still governs the upload while the stay is recorded either way. The first point is recorded on zone entry, then one per interval. Minimum 1 minute, default 15. Treat the interval as a minimum rather than a schedule: Colota uses an inexact alarm so it does not need the exact-alarm permission, and Android delivers those late.

> [!TIP]
>
> Changes made in the editor take effect immediately, even when you are already inside the zone.

## Sharing zones

You can share all your geofences with another device or another user via a setup link instead of recreating zones by hand.

1. Open the **Geofences** screen
2. Tap the share icon in the top bar
3. The system share sheet opens with a `colota://setup?config=...` link
4. Send the link through any messenger, email or as a QR code

When the recipient opens the link, Colota shows the import confirmation screen listing every incoming zone. By default, tapping **Apply Configuration** appends the zones to the recipient's existing list. A "Replace zones with the same name" toggle on the confirmation screen overwrites the existing zone of that name instead. If several zones share the name, one is left.

The share button is all-or-nothing - every zone in the list is included. The `id`, `createdAt` and `enabled` fields are stripped, so imported zones always start enabled.

To share zones together with your tracking, sync and API settings in a single link, use **Settings › Share setup** instead (see [Deep link setup](deep-link-setup.md#sharing-from-the-app)).

See the [Deep link setup](deep-link-setup.md#geofences) guide for the full payload format.

## Reporting zones to your server

Colota can tell your server which zones each point is in, pause zones and plain zones alike.

1. Go to **Settings › Connection › Request format**
2. Turn on **Send current geofences**, **Send enter and leave events** or both under **Geofences**

Current geofences put `inregions` with the zone names on every point. Enter and leave events go to the same endpoint as messages of their own. See [API reference](/docs/api-reference#geofences) for the formats.

## How it works

- Zone detection uses the Haversine formula (1-2ms per check)
- When entering a pause zone, Colota keeps recording for 3.5× your tracking interval before pausing - this logs several real arrival points near the zone boundary, which backends like GeoPulse need to confirm a trip has ended. The delay uses your configured interval.
- The notification shows "Paused" with "Inside zone", "Zone WiFi" or "No movement" and when tracking resumes. The zone name only appears on the Dashboard
- While **Turn GPS off on WiFi** or **Turn GPS off without movement** has GPS off, zone exit is detected when GPS resumes
- If you leave before the entry delay completes, the delay is cancelled and tracking continues uninterrupted
- Switching tracking profiles during the entry delay does not skip or restart it
- A stationary profile stays active inside a zone, but records nothing while the zone has GPS off
- Tracking resumes once two positions in a row are farther from the center than the radius plus their accuracy, so a single wrong position doesn't end the pause. The first of the two is saved once the second confirms it. If no second position arrives within a minute, Colota requests one just to check, without saving it
- If GPS goes quiet while paused (for example, indoors for a long stretch), Colota periodically requests a fresh position to check whether you have left
- Zone checks happen every location update with minimal overhead
- You can create unlimited geofence zones

## Anchor points

When you exit a pause zone, Colota saves a synthetic location at the geofence center. This gives your new trip a clean start point rather than somewhere mid-road where GPS first locks in. Anchor points report accuracy 0 so they pass any downstream quality filter and are recognizable as synthetic in backend data, and are timestamped 1 second before the first real GPS fix after leaving the zone, ensuring correct chronological order. Zones with a radius over 1 km get no anchor point, because the distance from the center to the edge would count as part of the trip. **Stationary heartbeat** still saves points at the center of such a zone.
