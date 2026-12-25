---
title: "Tracking profiles"
description: "Conditions, priority and the values a profile replaces"
lede: "Change how often Colota records and syncs when a condition is met."
---

A tracking profile is a rule: while a condition holds, such as charging, Android Auto or a speed, Colota records and syncs with that profile's interval, movement threshold, accuracy filter and sync interval instead of the Tracking & sync values.

## Use cases

- **Charging** - Increase tracking frequency while plugged in (battery isn't a concern)
- **Driving** - Switch to frequent updates when Android Auto or your car's Bluetooth connects, or speed exceeds a threshold
- **Walking** - Use longer intervals at low speeds to conserve battery
- **At home or work** - Use longer intervals while on a trusted Wi-Fi network
- **Stationary** - Record a periodic heartbeat point (e.g. every 30 min) as proof-of-presence while not moving

## Setup

{{< beside "TrackingProfiles|Tracking profiles" "2|975|201" >}}
1. Open **Settings › Tracking profiles**.
2. Tap **+** to create a profile.
3. Choose a condition, such as **Charging**.
4. Set the priority and add a name if you like. If several profiles match, the highest number wins.
5. Set the tracking interval, movement threshold, accuracy filter and sync interval.
6. Tap **Create profile** to save.
{{< /beside >}}

> [!TIP] What if priorities are equal?
>
> The older profile wins. [Learn about priority](#priority)

The editor's first line reads the rule back as you build it, for example "When charging, track every 5 s, any movement and sync each fix." Tap a profile in the list to edit it; Delete is at the bottom of the editor.

{{< screenshots "ProfileEditor|Profile editor" >}}

## The list

The list opens with a line that says which profile is in force and its values, "No profile active · Tracking & sync applies: …" while tracking runs without one, or "Profiles apply while tracking runs" while tracking is off. Below it every profile is one row in evaluation order, reading as a sentence: condition, then what it records, then how it syncs, for example "When charging · Every 5 s, any movement · syncs each fix". The row in force opens with "Active". The switch beside a row enables or disables it without opening it; a disabled profile is never in force.

## Condition types

| Condition            | Trigger                                                             |
| -------------------- | ------------------------------------------------------------------- |
| **Charging**         | Phone is plugged in to a power source                               |
| **Android Auto**     | Android Auto is connected                                           |
| **Bluetooth device** | Connected to the paired device you pick, such as your car           |
| **Wi-Fi**            | Connected to a Wi-Fi network                                        |
| **Wi-Fi network**    | Connected to the network you name (SSID)                            |
| **Speed above**      | Average speed exceeds the speed you set (km/h or mph)               |
| **Speed below**      | Average speed drops below the speed you set (km/h or mph)           |
| **Stationary**       | Still for the activation delay (60 s by default). **GPS stays on.** |

> [!NOTE] Need to pause GPS?
>
> To pause GPS while you stay in one place, use a [geofence](geofencing) that turns GPS off on WiFi or without movement.

Wi-Fi conditions react to network changes as they happen. A lost connection deactivates after the profile's deactivation delay — set it to 0 if you want the profile to drop the instant the network disappears. New Wi-Fi / Wi-Fi network profiles get the usual 0 s activation and 60 s deactivation defaults.

The Bluetooth device condition is for cars without Android Auto: pick the car's audio system from your paired devices and the profile applies while the phone is connected to it. The device is matched by its address, so renaming it does not break the profile. Listing paired devices and seeing connections needs the **Nearby devices** permission (Android 12+), which the device list asks for. Without it the condition never matches. Like Wi-Fi, a disconnect deactivates after the profile's deactivation delay, which also rides out a short drop when the car restarts.

Speed conditions use a rolling average of the last 5 GPS readings to avoid triggering on momentary speed spikes. The stationary condition uses a fixed speed threshold (0.3 m/s) that has to hold across 60 seconds of fixes, so unlike speed-below it does not flap on GPS noise near zero. The window is measured over the fixes themselves, so a stretch with no fixes at all is not counted as stillness and the profile waits for the stream instead of switching on.

> [!CAUTION] Wi-Fi condition caveats
>
> Reading a network name counts as location access, so a **Wi-Fi network** profile makes the location indicator flash briefly when the app checks the network after a change. It is not continuous: the name is read once per network change, not held for the session.
>
> **Wi-Fi** means the phone is connected to a Wi-Fi network, whether or not a VPN owns the traffic; Ethernet does not match.
>
> SSID matching is case-insensitive. The name is read when the network changes and when Location comes back on. Without location permission, or with Location turned off at that moment, Android hides the name and the **Wi-Fi network** condition does not match.

> [!TIP] Stationary profile
>
> Colota starts the motion detector when the device goes still. It watches accelerometer variance and the hardware significant motion sensor together, so moving again usually ends the profile within seconds rather than at the next fix. That is why the editor hides the deactivation delay here.
>
> The sensor is not a guarantee. It can miss a slow, gentle start, and not every device has the hardware sensor that can wake a sleeping phone. If it does not notice you starting to move, the profile ends only once GPS reports movement, which at a long interval means waiting for the next fix.
>
> Stationary profiles always use a **0m** distance filter and ignore the setting. Fixes taken in one spot sit a few meters apart, so anything larger would drop the points the profile is there to record.

> [!CAUTION] Accuracy filtering affects stationary detection
>
> The stationary condition needs GPS speed below 0.3 m/s across 60 seconds of fixes, and the accuracy filter can stop that working from either direction. Too loose (40m or more) and noisy fixes report speeds above the threshold, restarting the count. Too tight and the fixes are dropped before the speed check ever sees them, which leaves the condition with nothing to measure. Either way the profile does not activate. Around 15m keeps both out of the way.
>
> Your distance filter does not have that effect: whenever a speed or stationary profile is enabled the app asks Android for every fix, and the filter only decides what gets saved.

## Profile settings

Each profile overrides the default tracking configuration with:

- **Tracking interval** - How often to request a location fix (seconds)
- **Movement threshold** - Minimum movement required between updates (meters or feet)
- **Accuracy filter** - Drops fixes less accurate than this while the profile is active (meters or feet). Leave it empty to keep the Tracking & sync filter. A value can be looser or stricter than that filter and applies even when it is off.
- **Sync interval** - How often to sync with the server (Instant, 1 min, 5 min, 15 min, or Custom)
- **Priority** - Determines which profile wins when multiple conditions match simultaneously (higher wins; equal numbers go to the older profile)
- **Activation Delay** - How long the condition must keep matching before the profile is applied (seconds, default 0 = immediate). Prevents activating on brief spikes, e.g. a momentary speed reading. For the Stationary condition it instead sets how long the device must be still before the profile activates (default 60s).
- **Deactivation Delay** - How long the profile stays active after its condition stops matching, also when a lower-priority profile matches (seconds). Prevents rapid toggling when conditions fluctuate.

Profiles switch on and off on the fixes the Tracking & sync filter lets through. A speed profile with a looser filter of its own also counts the less accurate fixes within that filter, but only when the GPS chip reports a speed with them, which most cell fixes don't, and not in a pause zone. Other profiles and the stationary condition see only the fixes that pass the Tracking & sync filter.

When creating a new profile, the tracking interval, movement threshold and sync interval are pre-filled with your current Tracking & sync values, and each field says which value it replaces. The values a profile hands back to are the ones the service loaded when tracking started; a Tracking & sync change applies at the next restart. A profile's sync interval applies at the switch, counted from the last scheduled sync; a shorter one syncs at once when that much time has already passed.

**Choosing delay values:** together the two delays make a profile "sticky" - hard to switch on by accident, hard to switch off by accident. Clean on/off signals like Charging and Android Auto want activation 0 (switch the instant you plug in or connect) plus a small deactivation delay so a brief disconnect or cable wiggle does not drop you. Noisy signals like speed want both: an activation delay to ignore short spikes (a Driving profile won't trigger from one GPS glitch while you walk) and a longer deactivation delay to ride through red lights, traffic and tunnels without flapping. Rule of thumb: if a profile keeps flickering on and off, raise the delays; if it reacts too slowly, lower them. Tracking never stops during either wait - you stay on your defaults through an activation delay, and on the profile through a deactivation delay.

## Priority

When multiple conditions match at the same time, the profile with the highest priority wins; equal priorities go to the older profile. The list shows profiles in that order, so it is the order they are checked in.

> [!TIP] Combining Profiles
>
> If you use both a Speed Below and a Stationary profile, give Stationary the higher priority. Otherwise the speed profile keeps GPS running at its interval and the stationary heartbeat never kicks in.

## Example configurations

| Profile | Condition | Interval | Distance | Priority | Activation | Deactivation | Use case |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Stationary | Stationary | 1800s | 0m | 40 | 60s | n/a | Heartbeat while not moving |
| Driving | Android Auto | 10s | 1m | 30 | 0s | 30s | Detailed route while driving |
| Car | Bluetooth device | 5s | 0m | 30 | 0s | 60s | Detailed route in a car without Android Auto |
| Walking | Speed below 8 km/h | 60s | 2m | 20 | 20s | 45s | Battery-friendly on foot |
| Home | Wi-Fi network | 300s | 10m | 25 | 0s | 60s | Relaxed updates on a trusted network |
| Charging | Charging | 15s | 0m | 10 | 0s | 30s | High accuracy while plugged in |

Note that Stationary has the highest priority so it takes over from Walking when you stop. Charging has the lowest priority so a more specific profile (e.g. Driving) wins when both match.

## How it works

- When tracking starts, all enabled profiles are evaluated against current conditions
- The highest-priority matching profile's settings override the defaults
- If a profile has an activation delay, its condition must keep matching for that long before it is applied; if the condition drops first, or a higher-priority profile takes over, the activation is cancelled
- When the condition no longer matches, a deactivation delay timer starts, also when a lower-priority profile matches
- If the condition matches again before the delay expires, the timer is cancelled. A higher-priority profile that matches still takes over as soon as its own activation delay has passed
- After the delay expires, the highest-priority matching profile takes over once its activation delay has passed. Until then, or if nothing matches, settings revert to the defaults configured in the Settings screen
- Profile changes made in the editor take effect immediately on the running service
- **Tracking & sync** shows the active profile above the Recording and Sync interval groups with the values in force, and above the Accuracy filter card when the profile has its own filter. The rows below are the defaults the profile is overriding

## Active profile indicators

When a profile is active, Colota shows it in three places:

- **Dashboard** - The state line reads "Tracking · ProfileName"
- **Tracking profiles** - The list's first line names it with the values in force, and its row opens with "Active"
- **Tracking & sync** - A line above the Recording and Sync interval groups names it with the values in force, and one above the Accuracy filter card when the profile has its own filter

All of them clear when the profile deactivates (after the deactivation delay) or when tracking stops.

A blank name saves as the condition's name, so two untouched charging profiles are both called "Charging"; a setup link import replaces a profile by name, so give profiles you share distinct names. Sharing a **Wi-Fi network** profile also shares the network name it watches, and sharing a **Bluetooth device** profile shares the device's name and address. A shared Bluetooth profile only matches on a phone paired with that same device and with Nearby devices allowed.
