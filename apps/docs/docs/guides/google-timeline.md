---
title: "Moving from Google Timeline"
description: "Exporting from Google, importing and what carries over"
metaTitle: "Google Timeline alternative for Android"
metaDescription: "Export your Google Timeline on Android, import the file into Colota and keep recording trips and places on the phone. Works offline, no server needed."
---

Colota reads the Timeline export from your phone and keeps recording from there. The history stays on the phone, and no account or server is needed.

## 1. Export from Google

Export before you turn Timeline off or delete its data.

1. Open the Android **Settings** app
2. Go to **Location › Location services › Timeline**
3. Tap **Export Timeline data**, then **Continue**
4. Pick a folder and tap **Save**
5. Wait for the **Export complete** notification

An older `Records.json` from [Google Takeout](https://takeout.google.com) works too. Google removed Location History from Takeout in late 2024, so this only helps if you saved the file before then.

Colota can't read an iPhone export that starts with `[`.

## 2. Import into Colota

An import can't be undone. If Colota already holds data, take a [backup](./backup-restore) first.

{{< screenshots "Import|Import preview" >}}

1. Go to **Settings › Export & import**
2. Tap **Import a file** and pick the export
3. Check the date range and the number of new locations in the preview
4. Tap **Import N locations** and confirm

A Timeline export can also hold signals without a position. The preview counts them as unusable rows. No location is lost.

Import before you start recording. A later export also covers the days Colota recorded, and those days then show both tracks.

[Data import](./data-import) covers duplicates, very large files and sending the points on to a server.

## 3. Keep recording

Tap **Start tracking** on the Dashboard. [Quick start](/docs/getting-started/quick-start) lists the permissions and battery settings Colota needs to record in the background.

## What carries over

| In the export | In Colota |
| --- | --- |
| Recorded points and paths | Imported, with accuracy, altitude and speed where the file has them |
| Trips | Worked out again from the points: a new trip starts after 15 minutes without one |
| Visits and place names | Not imported. The stays between trips show as numbered places, and a name you give one applies to every visit there |
| Means of transport | Not imported |

## What is different

- **Views** - Each day has a map with its trips and stays in a list, and a table of its points. The summary covers a week or a month, with no year or all-time view. See [Location history](./location-history)
- **Browser** - Colota has no web interface. To see your history in a browser, send it to a [server you run](/docs/integrations/overview)
