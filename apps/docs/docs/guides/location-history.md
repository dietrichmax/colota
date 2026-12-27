---
title: "Location history"
description: "Days, trips, stays, named places, points, exports and the summary"
---

The **History** tab shows one day of recordings at a time: the track on a map, the day's trips and stays and every point. It reads the database on the phone, so it works without a server.

{{< screenshots "LocationHistory|Location history" "Trips|Timeline" "TripDetails|Trip detail" >}}

## Picking a day

- **Chevrons** - Step one day back or forward
- **Calendar** - Tap the date to open it. A day with data carries a dot under its number. Tap the calendar's header to pick a year, then a month
- **Go to today** - In the app bar on any other day
- **Last day with data** - Offered on a day with nothing recorded

## Views

Three tabs sit under the date:

| View | Shows |
| --- | --- |
| **Map** | The day's track, one colour per trip. Each trip starts at a solid disc and ends at a ring. Each stay is a numbered ring in place of the trip ends it sits between, with its name under it once you name the place. Where two rings would overlap, the one you picked or else the lower number shows until you zoom in |
| **Timeline** | The day in order: a row per stay with its place and how long it lasted, and a row per trip with its start and end time, distance and duration |
| **Data** | Every point as a table row: time, coordinates, accuracy, altitude, speed, bearing, battery, power, time since the previous fix, sync and note |

On the map, the strip at the bottom lists the day's trips and stays in order. Tap one to highlight it and tap it again to show the whole day. A stay's ring on the map or its row in the Timeline highlights it too. In the Data view, tap a row's time to show that point on the map.

## Points

Tap a point on the map to open its card:

- **Coordinates** - Tap to copy them
- **Speed**, **Accuracy** and **Altitude** - Shown when the fix carried them
- **Sync** - Sent or Queued, shown when a server is set
- **Note** - Tap to add or edit a note on the point
- **Delete** - Removes the point from this device only. A point that already synced stays on your server, and one that has not synced is never uploaded

## Trips

A new trip starts after 15 minutes or more without a fix. A day whose points never spread more than 100 m has no trips and shows as one stay.

Tap a trip in the Timeline to open **Trip detail**:

- The trip on its own map, with chevrons to the previous and next trip
- Distance, duration, average speed and the point count, plus elevation gain and loss when the trip climbed or descended
- Speed and elevation charts, the elevation chart when the fixes carry altitude. Where a point has no speed, as in many imported files, the speed chart works it out from time and distance and says so under its heading
- **Export trip** and **Delete trip** in the app bar

Long-press a trip to select it, then tap more trips to add them. The app bar then offers **Export selected trips**, **Merge trips** for two or more trips that follow each other, **Delete trips** and **More** for selecting all or clearing the selection. Deleting removes the points from this device only.

To fix where a trip starts or ends, see [Editing trips](./editing-trips).

## Places

A stay is the time between two trips, plus the time before the first trip and after the last. That includes time when nothing was recorded, so how long it lasted is an estimate. Each spot gets a number for the day, so a stay back at an earlier spot shows that spot's number again.

To name a place:

1. Tap a stay on the map, in the strip under it or in the Timeline
2. Tap **Name this place**
3. Enter a name and pick how far from the stay still counts as this place: 25, 50, 100 or 200 m
4. Tap **Save**

Every stay within that distance takes the name, on every day. Where two places reach a stay, the nearer one names it.

At a named place, **More** (⋮) on the card holds **Edit Office**, to rename it, change the distance or delete it, and **This wasn't Office**, for a visit to the café next door that shows as the office. The café then gets a name of its own and the office keeps its other visits. Deleting a place leaves the history as it is, and its stays show as numbered places again.

Places are stored on the phone and are part of a backup.

## Exporting

- **Export day** - In the app bar on a day with trips
- **Export trip** - On Trip detail
- **Export selected trips** - In selection mode

Each opens the format picker. See [Data export](./data-export) for the formats.

## Summary

**Location summary** in the app bar opens **Summary**: distance, trips, active days and average distance per day for a week or a month. Pick **Week** or **Month**, step with the chevrons and tap a day to open it in Location history. There is no year or all-time view.
