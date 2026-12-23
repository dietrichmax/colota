---
title: "Data import"
description: "Formats, preview and additive imports"
metaTitle: "Import GPX, KML, GeoJSON and CSV location history"
metaDescription: "Import GPX, KML, GeoJSON, CSV, Google Timeline and Dawarich or GeoPulse exports into Colota on Android. Duplicates are skipped."
---

Merge location history from external files into your Colota database. Data Import is **additive**: existing locations are preserved and duplicates are skipped. Use this to recover from a Colota export, migrate from Google Timeline, or pull historical data from another tracker

> [!WARNING] Back up before a large import
>
> Imports can't be selectively undone. Points can only be removed one at a time, by trip, by age or all at once, so unpicking a large import means clearing a window that also holds genuine points. Take a [Backup](backup-restore.md) first if you're unsure.

## Supported formats

The format is detected automatically from the file content; you don't pick it.

| Format | Extension | Source |
| --- | --- | --- |
| **GeoJSON** | `.geojson` | Colota's own export, and the GeoJSON export of other location apps and servers: any FeatureCollection of Point or MultiPoint features with a time in `time`, `timestamp` or `tst`. |
| **Google Timeline (legacy)** | `Records.json` | Older bulk Location History export from [Google Takeout](https://takeout.google.com). Google removed Location History from Takeout in late 2024 - use this format for files exported before then. |
| **Google Timeline (new)** | `.json` | On-device export from **Android Settings › Location › Location services › Timeline › Export Timeline data**. |
| **GPX** | `.gpx` | GPS Exchange Format. Sport watches (Garmin TrackPointExtension supported), Strava, generic trackers. |
| **KML** | `.kml` | Keyhole Markup Language. Google Earth, GPS logger apps and QGIS. Placemarks with a TimeStamp or a time in their ExtendedData, and time-stamped tracks (`gx:Track`). |
| **CSV** | `.csv` | Any CSV with `latitude`, `longitude` and a time column such as `time`, `timestamp` or `tst`. Column order doesn't matter. A QGIS export with its geometry as `X` and `Y` works when the layer is in WGS 84. |
| **Dawarich** | `.zip` | The account export of Dawarich 1.3 or later. Colota reads its locations and leaves visits, places and the rest of the archive out. Speed is left out too, since older and newer points can store it in different units. |
| **GeoPulse** | `.zip` | The export of GeoPulse in its own GeoPulse format. Colota reads the raw GPS points and leaves the timeline, favorites and the rest of the archive out. Speed is converted from km/h, as in GeoPulse's GeoJSON and CSV exports. |

For exotic formats (Strava `.fit`, OwnTracks `.rec`, custom tracker dumps) - convert them to one of the above first.

### Getting a Google Timeline file

Google moved Location History off the cloud onto the phone in late 2024, so the export path depends on when you saved your data:

- **Google Takeout** (legacy `Records.json`): visit [takeout.google.com](https://takeout.google.com), choose **Location History** › **Export**. Google removed Location History from Takeout in late 2024, so this only succeeds for accounts that exported before then.
- **Google Maps app** (current): open Google Maps › tap your profile picture › **Your Timeline** › **Settings** › **Export Timeline data**. Exact menu names shift between Maps versions, so look for an "Export Timeline data" entry.
- **Android device settings** (current): **Settings › Location › Location services › Timeline › Export Timeline data**.

The exported file is saved to your phone's `Downloads` folder.

### Getting a Dawarich export

1. In Dawarich's account settings, choose **Export my data**.
2. When the export is ready, open the **Exports** page in the phone's browser and download the ZIP, so the file lands on the phone.
3. Import the ZIP as it is, without unpacking it.

### Getting a GeoPulse export

1. In GeoPulse, open the menu, then **Import/Export Data** and the **Export** tab.
2. Pick the **GeoPulse** format and **All Time**, then tap **Start Export**.
3. Download the ZIP to the phone and import it as it is, without unpacking it.

### Getting a Reitti export

1. In Reitti, open **Settings** and go to **Export Data**.
2. Pick the device and the dates, then tap **Export as GPX** and save the file on the phone.

## How to import

{{< screenshots "Import|Import preview" >}}

1. Go to **Settings › Export & import**
2. Tap **Import a file** and pick the file you want to import. A CSV needs a header with latitude, longitude (or QGIS's `X` and `Y`) and a time column
3. Wait for the parse to finish (a file with millions of points can take several minutes)
4. Review the preview: new locations, format and date range, and any duplicates or unusable rows being skipped
5. Optionally switch on **Also queue for upload** (see below), then tap **Import N locations** and confirm

For a file from Google Timeline, Dawarich, GeoPulse or Reitti, **Import from another app** under **Import a file** shows the steps that get the file onto the phone. Its **Choose file** button picks the file and brings you back to the preview.

### How duplicates are handled

Two rows are considered duplicates when they share the same timestamp (1-second precision) **and** their latitude/longitude match to ~10 cm. This means:

- Re-importing the same file is safe: every row is recognised as a duplicate, nothing changes.
- Two genuinely different samples taken seconds apart from nearby coordinates are both kept.
- Both file-internal duplicates (same point listed twice in the source) and DB-vs-file duplicates (the row already exists in your history) are detected.

### Invalid rows

Rows are dropped silently as "invalid" when any of the following hold:

- Missing latitude, longitude, or timestamp
- Coordinates out of range (latitude not in [-90, 90] or longitude not in [-180, 180])
- Timestamp more than 5 minutes in the future
- Geometry type isn't a Point or MultiPoint (a KML LineString in a file without a single timed point for example)

The preview shows the invalid count so you can decide whether to proceed.

## Import or import and queue

If you've configured an optional sync backend in **Settings › Connection**, the preview shows an **Also queue for upload** switch. It only affects whether the imported rows are also pushed out to that backend; either way the points land in Colota's local history.

### Import

- Rows are written into Colota with `sent=1` - flagged as already replicated.
- **The sync engine will not push them to your backend.**
- Use this when the backend already holds these points - for example, you're re-importing your own Colota export, or repopulating local history after a "Delete synced locations".

### Import and queue

- Rows are written into Colota with `sent=0` and enqueued for upload.
- The next sync cycle replicates them to your configured backend.
- Use this when the points are new to your backend - for example, you imported a Google Timeline archive and want the backend copy to mirror it too.

The switch **only appears when a sync endpoint is configured and offline mode is off**. It never appears for a Dawarich or GeoPulse export, since Colota may already send to that server. If it's missing, configure sync in **Settings › Connection** first.

> [!WARNING] Queueing fans the points out to your backend - irreversible there
>
> Once queued, the rows are uploaded as soon as the next sync runs. Removing them from the backend afterwards isn't something Colota can do for you. If you're importing a multi-year archive (100k+ points), expect the queue to fire that many upload requests against your backend; make sure it can handle the load.

## After import

- Imported rows show up immediately on the **Dashboard** and **Location History** screens.
- Trip detection re-runs on demand the next time you open a screen that uses it (the trip computation is derived from the locations table on the fly).
- If you imported with **Also queue for upload** on, the queue counter in **Data management** reflects the new pending rows; the next sync cycle replicates them to your configured backend.

## Edge cases

- **KML LineString-only tracks** are skipped. KML's schema doesn't carry per-vertex timestamps, so we can't invent them. In a file without a single timed point the vertices count as "invalid" in the preview so you know data was dropped. Beside timed points a LineString is the same track drawn again and doesn't count.
- **GPX without `<time>`** elements are skipped. Same reason - the locations table requires a timestamp.
- **GPX or KML files that end too early** are refused as unreadable if they stop inside a point, a KML placemark or a tag. Otherwise the preview warns that points may be missing, and you can still import everything before the cut. Importing the complete file later adds only what is missing.
- **CSV without lat/lon/time columns** is rejected with a clear error rather than silently producing zero rows.
- **Very large files** (500 MB+ Google Timeline exports) are read point by point. The preview keeps the points in a file in the app's cache until you import or discard them or close the screen, and for 15 minutes at most, so it needs free storage for a second copy. For millions of points the preview and the import can each take several minutes.
- **An import that stops partway** keeps what it wrote. Pick the file again to add the rest; the locations already in count as duplicates.
