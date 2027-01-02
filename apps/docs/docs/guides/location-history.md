---
title: "Location history"
description: "Days, trips, stays, named places, points, exports and the summary"
---

The **History** tab shows one day of recordings at a time: the track on a map with the day's trips and stays in a list over it. It reads the database on the phone, so it works without a server.

{{< screenshots "LocationHistory|Location history" "Trips|Trips and stays" "TripDetails|Trip detail" >}}

## Picking a day

- **Chevrons** - Step one day back or forward
- **Calendar** - Tap the date in the app bar to open it. A day with data carries a dot under its number. Tap the calendar's header to pick a year, then a month. **Today** brings you back to the current day
- **Last day with data** - Offered on a day with nothing recorded

## Map and list

The day's track is on the map, with one colour per trip. Each trip starts at a solid disc and ends at a ring. A stay is a numbered ring in place of the trip ends it sits between, with its name under it once you name the place. Where two rings would overlap, one of them shows until you zoom in: the one you picked, then the ones at either end of the trip you picked, then the lower number.

A sheet over the map lists the day in order: a row per trip with its start and end time, distance, duration and speed, and a row per stay with its place and how long it lasted. Pull the sheet up for the whole list or down for the map, or tap its top to move it. The next time you open **History**, the list is half open or all up, whichever you last moved it to.

Tap a trip or a stay, in the list or on the map, to zoom to it and open its row. Tap the row again, or the button that appears on the map, to show the whole day. Android's Back closes the open row or point card, then lowers a list that is all up, then leaves **History**.

On a phone paired with Colota Server, the layers button at the top right of the map switches to the map layers the server's admin added, such as aerial images. **Trip detail** and the **Dashboard** have it too.

The point count at the top right of the sheet opens the day's points as a table: time, coordinates, accuracy, altitude, speed, bearing, battery, power, time since the previous fix, sync and note. Tap a row to show that point on the map.

## Points

The day's map shows its points once you zoom in, and those with a note always. Tap a point to open its card:

- **Coordinates** - Tap to copy them
- **Speed**, **Accuracy** and **Altitude** - Shown when the fix carried them
- **Sync** - Sent or Queued, shown when a server is set
- **Note** - Tap to add or edit a note on the point
- **Delete** - Removes the point from this device only. A point that already synced stays on your server, and one that has not synced is never uploaded

## Trips

A new trip starts after 15 minutes or more without a fix. A day whose points never spread more than 100 m has no trips and shows as one stay.

Tap a trip, then **Trip detail** in its row, for:

- The trip on its own map, with chevrons to the previous and next trip
- Distance, duration, average speed and the point count, plus elevation gain and loss when the trip climbed or descended
- Speed and elevation charts, the elevation chart when the fixes carry altitude. Where a point has no speed, as in many imported files, the speed chart works it out from time and distance and says so under its heading
- **Export trip** and **Delete trip** in the app bar

Long-press a trip in the list to select it, then tap more trips in the list or on the map to add them. Tap a selected trip again to remove it. The app bar then offers **Export selected trips**, **Merge trips** for two or more trips that follow each other, **Delete trips** and **More** for selecting all or clearing the selection. Deleting removes the points from this device only.

To fix where a trip starts or ends, see [Editing trips](./editing-trips).

## Places

A stay is the time between two trips, plus the time before the first trip and after the last. That includes time when nothing was recorded, so how long it lasted is an estimate. Each spot gets a number for the day, so a stay back at an earlier spot shows that spot's number again.

To name a place:

1. Tap a stay on the map or in the list
2. Tap **Name this place** in its row
3. Enter a name and pick how far from the stay still counts as this place: 25, 50, 100 or 200 m
4. Tap **Save**

Every stay within that distance takes the name, on every day. Where two places reach a stay, the nearer one names it.

If the stay is in a geofence of 10 to 200 m, its name and radius are already filled in and the place sits at its center. Change them if you like, then tap **Save**. Only distances that reach the stay from that center are offered. The place and the geofence stay separate: a later change to one leaves the other as it is.

At a named place, **More** (⋮) in the open row holds **Edit Office**, to rename it, change the distance or delete it, and **This wasn't Office**, for a visit to the café next door that shows as the office. The café then gets a name of its own and the office keeps its other visits. Deleting a place leaves the history as it is, and its stays show as numbered places again.

Places are stored on the phone and are part of a backup.

## Exporting

- **Export day** - In the app bar on a day with trips
- **Export trip** - On Trip detail
- **Export selected trips** - In selection mode

Each opens the format picker. See [Data export](./data-export) for the formats.

## Summary

**Location summary** in the app bar opens **Summary**: distance, trips, active days and average distance per day for a week or a month. Pick **Week** or **Month**, step with the chevrons and tap a day to open it in Location history. There is no year or all-time view.
