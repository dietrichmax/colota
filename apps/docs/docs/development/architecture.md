---
title: "Architecture"
description: "App stack, native modules, React Native layer and shared package"
---

Colota is a monorepo with three workspace packages:

```text {title="Workspace"}
colota/
├── apps/
│   ├── mobile/       # React Native + Kotlin Android app
│   └── docs/         # Hugo documentation site
└── packages/
    └── shared/       # Shared colors, typography, types
```

## Mobile app stack

The mobile app has a **React Native** UI layer and **native Kotlin** modules for background GPS tracking.

```text {title="App layers"}
┌─────────────────────────────────────────┐
│              React Native UI            │
│  ┌──────────┐ ┌──────────┐ ┌─────────┐ │
│  │ Screens  │ │  Hooks   │ │ Context │ │
│  └────┬─────┘ └────┬─────┘ └────┬────┘ │
│       └─────────────┼────────────┘      │
│              NativeLocationService       │
│              (TypeScript bridge)         │
├─────────────────────────────────────────┤
│         React Native Bridge             │
├─────────────────────────────────────────┤
│            Native Kotlin Layer          │
│  ┌──────────────────────────────────┐   │
│  │    LocationServiceModule         │   │
│  │    (bridge entry point)          │   │
│  └──────────────┬───────────────────┘   │
│   ┌─────────────┼──────────────────┐    │
│   ▼             ▼                  ▼    │
│ ForegroundService  DatabaseHelper  ...  │
│ SyncManager        GeofenceHelper       │
│ NetworkManager     SecureStorage        │
└─────────────────────────────────────────┘
```

## Native Kotlin modules

All native code lives in `apps/mobile/android/app/src/`, organized by build flavor:

- `src/main/java/com/colota/` - Shared code: `bridge/`, `service/`, `data/`, `sync/` (with `sync/http/` for the request code), `colotaserver/` (Colota Server), `network/`, `util/`, `location/` (interface + `LocationAccuracy`), `backup/`, `export/`
- `src/gms/java/com/colota/location/` - Google Play Services location provider
- `src/foss/java/com/colota/location/` - Native Android location provider

### Bridge modules

`LocationServicePackage` registers six React Native bridge modules: `LocationServiceModule` (the primary tracking-side bridge), `BackupServiceModule` (encrypted backups), `ImportServiceModule` (importing files), `MtlsBridgeModule` (certificates and Test connection), `ColotaServerModule` (Colota Server) and `BuildConfigModule` (build constants and the app language). The first four open every file and folder picker through `SafPickerCoordinator` (`util/SafPickerCoordinator.kt`). Each module holds its own instance, and every pick gets its own request code, so a result reaches only the pick that asked for it. A picked file is read off the main thread. A second tap while a picker is open picks nothing, a picker that does not open rejects with `E_PICKER_LAUNCH`, and a pick gives way to the next one once its picker is gone, even while its file is still being read.

### LocationServiceModule

The primary React Native bridge module (exposed as `"LocationServiceModule"`). Handles all JS-to-native communication for:

- Service control (`startService`, `stopService`)
- Database queries (`getStats`, `getLocationsByDateRange`, `getDaysWithData`, `getDailyStats`, `countOlderThan`, `countUnsentOlderThan`)
- Geofence CRUD operations
- Settings persistence
- Device info, file operations, authentication

Emits events back to JavaScript:

- `onLocationUpdate` - new GPS fix received
- `onTrackingStopped` - service stopped (user action or OOM kill)
- `onSyncError` - 3+ consecutive sync failures
- `onSyncProgress` - batch sync progress updates with `{sent, failed, total}`, plus `remaining` on the one event that ends a pass. Points recorded during a pass can stay queued, so `sent + failed` reaching `total` does not mean the queue is empty
- `onDatabaseCompacted` - the detached `VACUUM` after a bulk delete has finished, with `{success}`, so a size read before it is known to be stale
- `onPauseZoneChange` - entered or exited a geofence pause zone
- `onProfileSwitch` - a tracking profile was activated or deactivated
- `onAutoExportComplete` - auto-export finished with `{success, fileName, rowCount, error}`

### BackupServiceModule

React Native bridge module (exposed as `"BackupServiceModule"`). Owns the encrypted backup pipeline end-to-end so the JS layer never touches credentials, the SQLite file, or the Argon2 key directly. JS-callable methods:

- `pickBackupDestination` / `pickBackupSource` - launches the Storage Access Framework picker (`ACTION_CREATE_DOCUMENT` / `ACTION_OPEN_DOCUMENT`).
- `createBackup(uri, password)` - validates password strength, claims an operation mutex, runs `BackupBuilder` against a cacheDir-staged file, then atomically copies into the SAF destination. Stops promotion to a foreground service when finished.
- `describeBackup(uri, password)` - reads the archive's `manifest.json` and stops there, returning `createdAt` and `appVersion`. It claims the same operation mutex but starts no foreground service, pauses no writers and extracts nothing, so a wrong password costs a retry rather than a stopped recording. The manifest is the first entry the builder writes, so the read costs one key derivation and the first chunk. A schema newer than the installed app is refused here, before any destructive control is offered.
- `restoreBackup(uri, password)` - cancels the location service and any auto-export work, polls until both stop, blocks further `DatabaseHelper` writes (until the restore ends, starting or stopping tracking is ignored and Sync now is rejected), waits for a running Colota Server upload, then runs `BackupRestorer`. Its `finally` writes `tracking_enabled=false` whenever the database was replaced, success or failure, so the destination device doesn't auto-resume; the write sits in the `finally` and not the try because a throw after the swap would otherwise leave the flag as the archive carried it and recording could resume at the next revive. The same `finally` re-arms the auto-export alarm from whichever DB is live, because `pauseAllDbWriters` cancelled it whether or not the restore went through, and starts tracking again through `TrackingControl.start` when the restore failed before it replaced the database. Any failure raised after the swap that is not `SECRETS_PARTIAL` is reported to JS as `E_BACKUP_RESTORED_INCOMPLETE`, because a caller cannot otherwise tell from the code whether the swap already happened, and that answer decides whether it reloads the bundle.
- `applyRestore` - JS calls this after the success dialog is dismissed; it triggers `reactHost.reload()` so all modules re-read state from the restored DB.

Both `createBackup` and `restoreBackup` await `BackupOrphanCleanup.awaitComplete()` before claiming the operation mutex, ensuring the launch-time orphan sweeper can't race active operations.

Errors are surfaced to JS as `E_BACKUP_<ERROR_NAME>` codes that map onto the `BackupError` enum (`WRONG_PASSWORD`, `BAD_MAGIC`, `UNSUPPORTED_VERSION`, `UNSUPPORTED_KDF`, `UNSUPPORTED_SCHEMA`, `MISSING_ENTRY`, `INTEGRITY_FAIL`, `MIGRATION_FAILED`, `NO_SPACE`, `TRUNCATED`, `TAMPERED`, `SECRETS_PARTIAL`), plus `E_BACKUP_RESTORED_INCOMPLETE`, which is not an enum member but the code a post-swap failure is reported under.

### Backup pipeline

Native-only modules in `backup/` package. The on-disk format is documented in `BackupFormat.kt`.

| Module | Purpose |
| --- | --- |
| `BackupCrypto` | Chunked AES-256-GCM encrypt/decrypt keyed by Argon2id. Each chunk binds the file header into its GCM AAD so any header tamper invalidates the first tag. Argon2 is deferred until the first ciphertext chunk arrives so wrong-password rejection costs no key derivation. |
| `BackupFormat` | On-disk layout constants, `BackupHeader` data class, `BackupError` enum, and `BackupException`. 76-byte header (magic, format version, KDF id, KDF params, 32-byte salt, 8-byte nonce prefix, chunk size, reserved) followed by length-prefixed ciphertext chunks and an end-marker + chunk-count footer. |
| `BackupBuilder` | Snapshots the SQLite database via `DatabaseHelper.snapshotTo` (uses `VACUUM INTO` on API 30+, a copy of the file and its WAL as fallback), runs `integrity_check`, extracts secrets via `SecureStorageHelper.exportPlaintextForBackup()`, deflates everything into a zip, then streams it through `BackupCrypto.encrypt`. Picks Argon2 memory by `ActivityManager.isLowRamDevice` (32 MiB / 64 MiB). |
| `BackupRestorer` | Decrypts the file via a `PipedInputStream` into a `ZipInputStream`, extracts entries to a temp dir with bounded reads (zip-bomb defense), the database only while at least 50 MB of storage would stay free (`NO_SPACE` otherwise), validates the manifest schema version, runs `PRAGMA integrity_check` on the candidate DB, calls `DatabaseMigrations.migrateCandidate` to run any required migrations on the candidate, raises the candidate's location id sequence to the live database's if that is higher, so no id is handed out twice, replaces the candidate's Colota Server tables with the live ones, because the sync state belongs to this phone's keys and no backup holds them, except `colota_history`, which it empties because its ids name live rows, and `colota_places`, which it empties so the next sync joins the restored places with the account's, and marks every restored point as never to be sent unless the account is fresh (both in `LiveState`), then atomically swaps the live DB via `DatabaseHelper.replaceLiveDatabase`, then re-imports secrets. A migration that fails raises `MIGRATION_FAILED` rather than `INTEGRITY_FAIL`, because the archive is intact and it is this app's reading of it that failed. A failed secrets commit is surfaced as `SECRETS_PARTIAL` so the UI can prompt the user to re-enter credentials. `describe(input, password)` is the read-only half behind `describeBackup`: it stops at `manifest.json` and extracts nothing. |
| `BackupForegroundService` | Notification-only foreground service shown during long backups/restores. Uses `FOREGROUND_SERVICE_TYPE_SHORT_SERVICE`. Stopped by an intent that queues behind the start, because Android kills the app when a service stops before it called `startForeground`. Holds no work itself - the actual encryption stays in `BackupServiceModule`'s coroutine so the password `CharArray` lives only on the heap, not in service state. |
| `BackupOrphanCleanup` | Singleton kicked off from `MainApplication.onCreate` on a daemon thread. Sweeps `cacheDir/backup_temp`, `cacheDir/restore_temp`, `cacheDir/pending_backup.colota`, and `<dbDir>/Colota.db.incoming` left behind by a process death mid-operation. Exposes a `CompletableDeferred` so `BackupServiceModule` can await completion before claiming the operation mutex. |
| `PasswordStrength` | Mirror of the JS-side `passwordStrength.ts`. Enforces the 12-character floor and ~50-bit entropy floor; sequential runs and `<4` distinct chars cap the score. |

### ImportServiceModule

React Native bridge module (exposed as `"ImportServiceModule"`). Owns the location-import pipeline end-to-end: file picker, streaming parse, dedup against the live DB and the two-stage commit. JS-callable methods:

- `pickImportSource` - launches the SAF `ACTION_OPEN_DOCUMENT` picker via the shared `SafPickerCoordinator`. MIME hints cover JSON, XML, CSV (`text/csv` and `text/comma-separated-values`, the type Android's Downloads gives a `.csv`) and `octet-stream`; the bare `type = "*/*"` keeps `.geojson` and `.gpx` from being filtered out by strict providers.
- `importLocationsFromFile(uri)` - acquires the operation mutex, opens the file once, sniffs 4 KB for format detection, then prepends those bytes back via `SequenceInputStream` so the format-specific parser sees the full document without a second SAF open. The rows go into an `ImportStaging` file, which the module stashes for the commit step; a new pick drops the one before.
- `commitImport(asQueued)` - reads the staged rows back in pages of 5,000 and inserts each page in its own transaction, so a failed commit can leave earlier pages in. A failure rejects with `E_IMPORT_COMMIT_FAILED`, or with `E_IMPORT_NO_SPACE` when it filled the storage, and drops the staging file, as a success does; picking the file again skips what went in as duplicates. When `asQueued=true` it also reads the live `ServiceConfig`, rebuilds payloads via `PayloadBuilder` (the same one the live tracking path uses) and inserts paired queue rows. Rejects with `E_IMPORT_SYNC_UNAVAILABLE` before it takes the staging file if no endpoint is set or offline mode is on, so a stale UI state can't bypass the gate.
- `cancelImport` - sets the cancellation flag and clears the stash. A preview that finishes after the flag is set is not stashed.

The staging file is guarded by a 15-minute TTL job, so a preview-then-walk-away doesn't keep it in the cache. Cancellation flows through an `AtomicBoolean` that the parsers check at array boundaries and the dedup checks per point.

Errors surface to JS as `E_IMPORT_*` codes: `E_IMPORT_UNSUPPORTED`, `E_IMPORT_CANCELLED`, `E_IMPORT_NO_PENDING`, `E_IMPORT_SYNC_UNAVAILABLE`, `E_IMPORT_NO_SPACE` for a preview that `ImportStaging` stopped for lack of storage and for a commit that filled it, `E_IMPORT_FAILED` for any other failed preview, running out of memory included, whose message and log line name the exception's class and top stack frame only, since a parser's message quotes the file, `E_IMPORT_COMMIT_FAILED` for any other failed commit, plus the shared `E_BUSY` when another operation holds the mutex.

### Import pipeline

Native-only modules in the `importer/` package. Each format-specific parser hands every row to a sink as it reads it (`read(input, cancelled, nowSec, out)`) and returns how many were invalid, GPX and KML also whether the file ends before its root element does (`XmlReadResult`), which the preview shows as a warning; the dispatch logic in `LocationImporter` picks one based on a 4 KB content sniff.

| Module | Purpose |
| --- | --- |
| `LocationImporter` | Orchestrator. Detects format from the sniff (a ZIP's first entry: `metadata.json` for GeoPulse's export, anything else for Dawarich's account export, XML root for GPX/KML, JSON top-level keys for GeoJSON / Google Timeline, the CSV header through `CsvParser.parseHeader`; a leading byte order mark is skipped), dispatches to the per-format parser into `ImportStaging`, then reads the database's points in the file's time range, 5,000 at a time as `getDailyStats` does, and removes every staged row at the same second and position (6 decimals). Memory stays one page of rows whatever the size of the file or the history, plus one GeoJSON feature or KML placemark, which the parsers read whole. On commit, the recovery path writes `sent = 1` and skips the queue; the migration path (`asQueued=true`) builds payloads via the live `PayloadBuilder` against a synthetic `android.location.Location` so the import path can't drift from the live tracking path. |
| `ImportStaging` | One import's rows between preview and commit, in a SQLite file in the app's cache (`import/rows.db`, journal and sync off). Its primary key is the dedup key, so a file's own duplicates fold as they arrive and the first copy stays. `forEachPage` reads them back in time order by keyset, because an `OFFSET` or one cursor over every row makes Android run the query again for each window. `create` deletes what a killed process left. `fill` throws `SQLiteFullException` once less than twice the staging file's size plus 50 MB of storage is free, checked every 5,000 rows, since the commit's copy of the rows with its index is larger. A queued commit, with its payloads, takes about five times the staging file's size and is not covered. |
| `GeoJsonParser` | Streaming `android.util.JsonReader`-based parser for a `FeatureCollection` of `Point` features (scalar properties) or the columnar `MultiPoint` features Colota exported in 1.12.0 through 1.16.0 (per-point attributes as parallel arrays, including `note` / `battery_status`), zipped by index. The MultiPoint reader is permanent: such a file can be the last copy of data since deleted from the device. The writer emits Point features only. Tolerates foreign shapes - any feature without a recognised time / non-Point-or-MultiPoint geometry is counted as invalid and dropped, but parsing continues. Property names come from `NamedFields`, which `CsvParser` and `KmlParser` share; when two time keys are present the first that reads wins. The short keys `acc` and `alt` read 0 as unknown, since their writers put 0 for a missing value. A feature with a `sourceType` property is GeoPulse's, whose `velocity` is km/h and is divided by 3.6; a negative one reads as unknown. |
| `GoogleTimelineParser` | Handles both Google Timeline schemas in a single pass: legacy Takeout (`locations[].latitudeE7/longitudeE7/timestampMs`) and the new on-device export (`semanticSegments[].timelinePath[]` + `rawSignals[].position` with degree-suffix coord strings). Visit/activity inferences are intentionally skipped. An on-device time keeps the zone of its offset through `OffsetZones` (a whole hour as `Etc/GMT` or UTC, a half or three-quarter hour as a region zone with that offset at that instant), so Colota Server files the point under its own local day; a legacy time is UTC and keeps the phone's zone. |
| `GpxParser` | `XmlPullParser`-based. Collects `<wpt>` + `<rtept>` + `<trkpt>` uniformly into the flat locations table. Recognises Garmin's nested `TrackPointExtension` wrapper so sport-watch metadata (speed, course) lands on the row, and GPX 1.0's `speed` and `course` written straight into the point. It and `KmlParser` build their parser through `xmlParser` (`XmlReadHelpers.kt`), which refuses a DOCTYPE before the root element with `UnsupportedFormatException`, since `Xml.newPullParser` expands its entities. |
| `KmlParser` | `XmlPullParser`-based. Reads `Placemark/Point/coordinates` (KML's `lon,lat[,alt]` order, flipped back internally) with `TimeStamp/when` or a time in `ExtendedData`, read by `KmlExtendedData` (Colota's `Data`/`value` and GDAL's `SchemaData`/`SimpleData`), which also gives the point's accuracy, altitude, speed, bearing and battery, and `gx:Track` (alone or inside `gx:MultiTrack`) through `KmlTrack`, which pairs its `when` and `gx:coord` elements by position. `LineString`-only Placemarks are dropped since the KML schema doesn't carry per-vertex timestamps, and their vertices count as invalid only in a file without a timed point: beside timed points a LineString is the same track drawn again, as in Colota's own export and GPSLogger's. |
| `CsvParser` | Header-driven; maps columns by name with the aliases in `NamedFields` (`lat`/`latitude`, `lon`/`lng`/`longitude`, `time`/`timestamp`/`iso_time`, etc.) so foreign column orders work without renaming. Without a latitude or longitude column it takes GDAL's `X` and `Y` from the first two columns, where QGIS writes them, and a time may also be GDAL's `2023/11/14 22:13:20+00`, under a `timestamp` name too. Records come from `CsvRecords`: a quoted field may hold commas, `""` for a quote and line breaks (a multi-line note in Colota's own export); a quote still open 20 lines on drops only its own line. A byte order mark before the header is skipped. Rejects headers missing the required lat+lon+time columns with `UnsupportedFormatException`. A header with a `source_type` column is GeoPulse's, whose `velocity` is km/h and is divided by 3.6; a negative one reads as unknown. |
| `DawarichArchiveParser` | Streams Dawarich's account export through `ZipInputStream` without unpacking it. Reads only the `points/*.jsonl` entries, one point per line through a lenient `JsonReader`, and drains every other entry so a cancel lands inside it. A Google Takeout ZIP is refused at its first `Takeout/` entry, and a ZIP without a `manifest.json` that names its `format_version` is refused with `UnsupportedFormatException`; the format and Dawarich version go to the log. `velocity` is skipped, as an archive mixes km/h and m/s. Dawarich's battery numbers (0 unknown to 3 full) are the same as `BatteryStatus`. `ImportServiceModule` never offers these points for upload, since Colota may send to that Dawarich. |
| `GeoPulseArchiveParser` | Streams GeoPulse's export through `ZipInputStream` the same way. Reads the `points` array of `raw-gps-data.json` and drains every other entry. A ZIP whose `metadata.json` doesn't name the `geopulse` format, or that has none, is refused with `UnsupportedFormatException`; the version goes to the log. Speed is stored in km/h there and divided by 3.6; a negative one reads as unknown. As for Dawarich, `ImportServiceModule` never offers these points for upload. Both parsers skip entries through `ZipEntries.skipEntry`, which checks the cancel flag. |
| `JsonReadHelpers` | Shared `JsonReader` extensions (`readNullableInt`, `readNullableDouble`; numbers written as text go through `toFiniteDoubleOrNull` in `NumberText.kt`, which every parser uses for its optional values, so NaN or infinity reads as unknown) plus `parseIso8601Seconds` backed by pre-built immutable `DateTimeFormatter` instances (thread-safe and ~10× faster than `SimpleDateFormat`, which matters for Timeline files with 100k+ timestamps). |
| `ImportFormat` / `ImportRow` / `UnsupportedFormatException` | Shared data types. `ImportRow` is the normalised location shape produced by every parser before dedup; format-specific quirks (E7 coords, ISO timestamps, degree-suffix strings) are resolved before construction so the orchestrator never sees them. |

The on-disk format is **never** authoritative for sync decisions: imported rows go in with `sent = 1` by default (no re-upload), and only the **Also queue for upload** switch on the import preview flips that to `sent = 0` + queue rows. See [Data import](../guides/data-import.md) for the user-facing semantics.

### LocationProvider abstraction

Location services are abstracted behind a `LocationProvider` interface (`location/LocationProvider.kt`), with flavor-specific implementations:

- **GMS** (`src/gms/`) - `GmsLocationProvider` wraps Google Play Services `FusedLocationProviderClient`
- **FOSS** (`src/foss/`) - `NativeLocationProvider` wraps Android's native `LocationManager`, using the platform `FUSED_PROVIDER` on Android 12+ where available and `GPS_PROVIDER` otherwise

Each flavor provides a `LocationProviderFactory` that instantiates and returns the correct implementation at runtime. The service and bridge code in `src/main/` depends only on the `LocationProvider` interface, never on a concrete class.

`requestLocationUpdates(...)` takes a `LocationAccuracy` (`high` / `balanced`, from the global **Positioning accuracy** setting) and each provider maps it to its own request: GMS to `Priority.PRIORITY_HIGH_ACCURACY` / `PRIORITY_BALANCED_POWER_ACCURACY` (100 / 102) and FOSS to `LocationRequestCompat.QUALITY_HIGH_ACCURACY` / `QUALITY_BALANCED_POWER_ACCURACY` (100 / 102), both behind a pure, unit-tested function. The API defines these as trade-offs, not distances; `QUALITY_BALANCED_POWER_ACCURACY` is also the builder's default.

`getCurrentLocation(...)` is deliberately requested at High accuracy (best-effort on the FOSS raw-GPS path below Android 12, where the compat API takes no quality hint) - it drives pause-zone exit, the pause watchdog and the stationary heartbeat, where network-only fixes could falsely end a geofence pause. `LocationAccuracy.fromWire()` falls back to `HIGH` for unknown or absent values.

### LocationForegroundService

An Android foreground service that runs continuously for GPS tracking. Manages:

- GPS location capture via the `LocationProvider` abstraction
- Pause zone detection (geofencing)
- Geofence entry delay - keeps recording for 3.5× the configured tracking interval before pausing on zone entry, logging real arrival points for backends like GeoPulse
- Anchor points - a synthetic location saved on zone exit as a clean start point for the departing trip, timestamped 1s before the first fix outside. A zone over 1 km gets none
- Geofence reporting - with Send current geofences or Send enter and leave events on (a field-mapped POST or an Overland batch, `ServiceConfig.followsGeofences`), `GeofenceTransitions` follows every enabled geofence on each fix that passed the filters, before the in-zone drop. Its names ride on each payload as `inregions` while current geofences are on, and its enters and leaves go out as events while those are on
- Battery critical shutdown (below 5% while unplugged), detected via a battery-broadcast receiver so it fires even while GPS is paused in a zone
- Location accuracy filtering (profiles switch on the fixes the global filter passes, and a speed profile with a looser threshold of its own also counts the chip speed of less accurate fixes within that threshold, except in a pause zone; an active profile's threshold decides what is recorded) and the global positioning accuracy mode
- Implausible fix filtering - an infinite or NaN speed counts as not reported. In `JumpFilter`, the position-jump filter drops a fix whose implied speed disagrees with the chip's, and the impossible-travel filter drops one that could only be reached faster than 400 m/s from the anchor (`lastKnownLocation`), with the gap measured by the monotonic clock. Probe and last-known fixes pass the same check before they become the anchor. After three rejections over 15 minutes the anchor is taken to be the bad fix; a plausible fix, a new anchor or a stopped stream starts the count again.
- Stationary detection - slows GPS to the profile's interval after 60s of fixes without movement; resume is driven by the shared `MotionStateDetector` (accelerometer variance, with SIG_MOTION as a fast-path for sharp wake events). It keeps working inside a pause zone and during an entry delay, since fixes reach `ProfileManager` before the in-zone drop; only a hold that stops the stream can prevent a verdict.
- Saving and queuing - `FixRecorder` saves the fixes that pass the filters, the zone heartbeats and the anchor points, and hands them to `SyncManager` with the payload fields and geofence names

**Alarms go through a receiver, not the service.** Each scheduler targets a `BroadcastReceiver` that then starts the service. That keeps the PendingIntent a plain explicit broadcast, and the foreground-service start runs inside the alarm's temporary allowlist window.

**Intent vs liveness.** The `tracking_enabled` setting records that the user wants tracking and deliberately survives process death and reboot. Whether a service exists right now is `LocationForegroundService.isRunning`; whether it was started is `isStarted`, set just before `onStartCommand` dispatches its action. Android can create the service and never deliver its start, and that instance has no location stream and no sync: on AOSP a restart after the app's task was removed calls `onTaskRemoved` instead, which only logs `Task removed (started=false)`. The watchdog and the app's revive read `isStarted`, never the setting, because a service the system killed leaves the setting true. Recovery is layered: the app reconciles the two whenever it reaches the foreground, and `TrackingWatchdogScheduler` covers the window while the app stays closed. Reconciling can also drop the intent rather than honour it: a revoked location permission means no service can record again, so the service ends tracking as soon as Android restarts it without the permission, and the watchdog does the same where no restart came. Both clear the flag, post the stopped notification and queue the status for Colota Server. An app opened before that turns tracking off by itself, without the notification and the status.

### NotificationHelper

Handles all notification logic for the tracking service:

- Channel creation and notification building
- Title is the recording state: "Tracking", "Paused", "Searching for GPS" or "Location services are off". From Android 12 the collapsed row shows the app name only when there is no title, so the notification sets none there: the state leads the text and the expanded view shows it as the title. Before Android 12 the state is the title. The stopped notification follows the same rule
- Text is the sending state ("All sent", "12 queued · last sync 3 min ago", "Offline mode"), after "Stationary", "Not recording" or how a pause resumes where one applies. `NotificationHelper.StatusInput` has no coordinate, zone or profile field and `statusInput()` in the service is its only builder
- `Notification.when` is the last fix received, so the header age updates without a post. An update posts when the title, the text or the fix minute changes. A state change always posts
- Both notifications are `VISIBILITY_PUBLIC`, since the text holds nothing private
- Small icon `drawable/ic_notification`: the launcher's monochrome pin and inner arc at 24 dp, without the outer arc and with the stroke doubled. `setColor(ICON_COLOR)`, the launcher background, colors the circle Android 12 and later draw behind it. `BatteryRecoveryWorker` and the stopped notification use the same icon and color, so the status bar shows one Colota icon whether tracking runs or has stopped; backup and auto-export keep `ic_menu_save`.
- While a live link runs, the text ends with "Sharing location until 14:30" and the notification offers Stop sharing, which ends every link through `LiveLinkEndReceiver`
- Deduplication to avoid unnecessary notification redraws
- Stopped notification, posted on a deliberate stop, by the tracking watchdog when Android refuses a background restart, by the watchdog or the service when the location permission is missing, and by the service when Android refuses the location foreground type because location services are off; in both refusal cases tapping it opens the app so the reconciler can resume. Two channels back it. `location_service_channel` at `IMPORTANCE_LOW` carries the ongoing status and any stop the user asked for; `tracking_stopped_channel` at `IMPORTANCE_DEFAULT` carries the ones they did not, so a killed service is audible instead of sitting silently under the ongoing notification. `buildStoppedNotification` defaults to the silent channel and callers opt in
- Notification text and channel names live in `res/values/strings.xml`, counts as `<plurals>`. A translation is a `values-<lang>/strings.xml`; a missing key falls back to English
- Stop reasons are the `StopReason` enum. The log and the `onTrackingStopped` event carry its name, the notification its translated text

### DatabaseHelper

SQLite database singleton with eight tables:

| Table                     | Purpose                                      |
| ------------------------- | -------------------------------------------- |
| `locations`               | All recorded GPS locations                   |
| `queue`                   | Locations pending upload                     |
| `settings`                | App configuration key-value pairs            |
| `geofences`               | Pause zone definitions                       |
| `tracking_profiles`       | Condition-based tracking profile definitions |
| `trip_boundary_overrides` | Manual trip merges and splits                |
| `transitions`             | Geofence events pending upload               |
| `places`                  | The named places as one row of JSON          |

Uses WAL (Write-Ahead Logging) mode and prepared statements for performance.

Schema migrations live in `DatabaseMigrations.migrate`, which `onUpgrade` calls. `Places.kt` holds the `places` table: JS reads the list and stores a new one only while the stored text is still the one it read (`replacePlaces`), and native draws the place IDs, since Hermes has no secure random source. Per-day stats for the calendar and summary (`getDailyStats`) live in `DailyStats.kt`, which reads locations in timestamp order, 5,000 rows per query. `LocationServiceModule` runs `getDailyStats` and `getDaysWithData` one at a time, so slow month scans leave database connections free for the tracking service.

Three additional methods support the backup pipeline:

- `snapshotTo(destFile)` - produces a transactional copy of the live DB. Uses `VACUUM INTO` on API 30+; on API 26-29 it copies the file and its `-wal` under the write lock and merges them in the copy.
- `DatabaseMigrations.migrateCandidate(file)` - runs schema migrations on a candidate file in `DELETE` journal mode before it is swapped in, so a migration failure leaves the live DB untouched.
- `replaceLiveDatabase(context, newDb)` - closes the singleton, then `DatabaseFileSwap.replace` drains the live WAL via `wal_checkpoint(TRUNCATE)`, deletes the live `-wal`/`-shm`/`-journal` sidecars, then atomically moves the candidate into place. Handles `AtomicMoveNotSupportedException` by staging through an `<dbName>.incoming` file. Synchronizes with `getInstance()` so concurrent callers either see the old singleton or the new file.

### SyncManager

Orchestrates batch location uploads with:

- Configurable batch size (50 items per batch, 10 concurrent HTTP requests)
- A pass sends the whole queue, each row at most once. An automatic pass checks the sync condition before every batch, a manual flush ignores it, and both stop when the endpoint changes
- Exponential backoff on failure. A periodic pass cut off after some rows takes the same steps, at most one interval, before it sends the rest, and a rate limit is waited out in full. A flush that is cut off wakes the periodic loop, which takes the same steps but never puts off its next tick. A geofence event that fails for any reason but a refusal is retried the same way. Instant mode comes back on its retry interval
- A pass stops on a 429, and nothing is sent until its `Retry-After` wait is over (60 s without one, capped at 15 min): the periodic tick, a manual or zone-entry flush and an instant send all hold. In the per-point format a pass also stops on a 5xx, a redirect or a network error once a group of 10 requests got nothing through, so an unreachable server costs one group of requests. A batch upload stops on its first 429, 5xx, redirect or network error
- Overland batch uploads go through `OverlandBatchSender`, which halves a batch the server rejects with a 4xx until the refused row is alone. The per-point format goes through `PointSender`, 10 requests at a time, the geofence events through `TransitionSender` after them, and `SyncSchedule` times the periodic tick and the backoff. The rate-limit wait lives in `SyncState`, so it outlives the service that met the 429
- Periodic sync scheduling. A new interval (a profile switch) applies to the wait already running, measured from when it began; a send or a backoff in progress finishes first. `DueUpload` keeps an upload that failed or was skipped because of the connection or the sync condition. It checks again 6 seconds after `NetworkMonitor.connection` last changed and runs if syncing is allowed, and the interval starts again from there. An interval that ran out while the phone slept counts too. After a failure the upload runs again when the backoff ends or once a different connection is there, which also starts the backoff again. A settings save restarts the loop: an upload it cancels or one that had failed runs again 6 seconds later
- Manual flush support
- One pass at a time: a periodic tick and a manual flush wait for the running pass. An instant send leaves its row queued while a pass runs, and a pass skips rows an instant send is posting or about to post
- On a phone paired with Colota Server, a second loop runs a Colota Server pass (`ColotaUploads`) on the same interval and sync condition, at least a minute apart unless a pass was missed, failed or rate limited, so an endpoint backoff and a long upload never hold each other. Colota Server reads `locations`, not the queue, and backs off on its own. When the server doesn't answer at all, the pass skips the trash, places, trip edits and status. Sync now in Data management runs a pass after it flushes the endpoint, Sync now on the Colota Server screen runs only the pass. A pass that fails or is rate limited, also one from Sync now while tracking is on, runs again when its wait ends instead of at the next interval
- On a paired phone, a third loop sends every running live link (`LiveSharing`) the points recorded since its last block, once a minute over any connection whatever the sync condition says. Offline mode holds the points. Ending a link is `LiveEndWorker`'s job: a one-time WorkManager task that runs on any network with internet access, also in offline mode and after tracking stopped, and tries again until the server answers or the link's time is up

### Colota Server sync

The classes in `colotaserver/` send encrypted history to Colota Server, one folder per flow: `format/` and `keys/` for the bytes and keys, `pairing/`, `takeover/` and `browser/` for the account, `blocks/` and `sync/` for the uploads, then `trash/`, `places/`, `tripedits/`, `live/`, `status/` and `maplayers/`. One 32-byte seed, shown as the 24 recovery words, gives the account's block key and a key check the server keeps (`SeedKeys`); whoever holds the seed reads and writes the whole history. `ColotaPairing` trades a pairing code for a device token kept with the server's address in `SecureStorageHelper` and out of backups, and creates the account's seed with new account and phone IDs; the first sync registers them. `ColotaRestore` takes over an existing account on a new phone with the sign-in password alone, when the server holds the seed wrapped with it, or with the recovery words and the password: it checks the seed against the key check, switches the account to a new phone ID and then reads the history onto the phone, every block opened with the block key and checked against its listing, listed in `colota_history` so it is never sent again. A read that stops goes on with the next sync, after that sync's uploads, so the phone's own points go up even while a block of the history doesn't check out. Points the phone held when the takeover began are never sent either. `ColotaUnpairing` removes the phone on the server, then its sync state, the points deleted on this phone and its keys even when the server doesn't answer, the token last, and waits for a takeover or an account creation under way. `ColotaServerModule` bridges them to a screen that takes a `colota://pair` link, creates the account or takes it over and shows the words, each step after `DeviceUnlock` asked for a strong biometric or the screen lock. While the words page is open or the takeover form asks for the words, `hideFromRecents` keeps its picture out of Recents on Android 13 and later, and shown words hide again when the app leaves the foreground. Under the server's name the screen shows the email of the account the phone is paired with, which `GET /v1/device` answers, or the server's address until it does. The same screen unpairs, also when the server answers 401 because the phone was removed or another phone took over. `ColotaSync` reads new points from `locations`, seals them into encrypted blocks per UTC day, each block of a day that is over with a summary block of the day's points thinned by `ThinPoints` (`DaySummary`), from which a year in the browser reads the day, and uploads them until the server holds them. It hands the sealing to `DaySealer` and the waiting uploads to `ColotaOutbox`. A restore of the server puts its blocks back as they were at the backup and gives `GET /v1/account` a new `restoreId`. Before its next uploads `ColotaReconcile` compares the phone's days with the server's, takes the server's blocks of each day that differs and seals that day again, so every point and edit since the backup goes up; a day whose blocks on the server are in a series the phone no longer seals is deleted and sealed again like a purged one. A block carries the manual trip edits at the boundaries before its points, so the browser cuts the same trips; a trip edit before a point this phone sends seals that day again, and a takeover keeps the history's edits on the new phone. Edits made in the browser come through the account's trip edits, a list sealed like the places list, whose edits readers take over a block's. Per boundary the edit made last counts, and the phone and the browser stamp an edit at least a second after the one it replaces, so a clock running ahead can't undo it: each pass `AccountTripEdits` takes the list's later edits into the phone's own, so their days seal again, and writes back the phone's later edit of a boundary the list holds, as well as its edits before points taken from the account's history, which no block of this phone carries. It keeps the list it last read or stored in memory and names it by its hash, so the server sends it again only after a change. An edit a takeover took from a block counts as older than any in the list, since a block doesn't say when it was made. A day that holds the kept points of a trash purge gets no summary, since the phone no longer has those points and a summary would hide them; a takeover and a purge read no summary's points. After each pass `AccountTrash` reads the account's trash, whose entries only the block key opens, and `TrashedPoints` moves the points they hide, by date or by time, out of `locations` into `colota_trash`, so no screen, export or sync shows them, and back once the entry is restored; a point this phone sends moves only once a block holds it. A trip or point deleted in the app moves at once: `PhoneTrash` keeps an entry for it, which the next pass seals and sends to the account's trash, at the earliest 5 minutes after its last point, since the server's clock decides up to when an entry hides points. Its points still go up, so the browser can restore them. `TrashPurge` then deletes one due entry for good on the recording phone: it reads back the UTC days the entry's points can lie in, keeps the points of those days that aren't the entry's and that the phone doesn't send itself, deletes every day that held one of the entry's points, seals the kept points into a block of a series of their own, lets the day's own points go up again and ends the entry, each step written before the next request so a crash repeats it. A due entry that doesn't open ends without deleting anything. After the trash it sends the phone's status (`StatusSender`): the model, the Android and app versions, whether tracking is on, whether location is turned on, allowed all the time and precise, battery optimization and how many points recorded before the pass the server still lacks (`UnsentPoints`), sealed under the block key for the server's ID of the device, only when a field changed or 6 hours passed. The Colota loop sends it once more when tracking starts, and a stopped service, or the watchdog turning tracking off, leaves it to `StatusWorker`, a one-time WorkManager job that sends it once a network the sync condition allows is there; under a Wi-Fi name or VPN condition, which WorkManager can't wait for, the stop sends nothing. `ColotaUploads` also keeps in the sync state why the pass stopped, and `ColotaSync` keeps when the server last stored a block; `ColotaStatus` reads both with the days the server holds back, for a line on the Colota Server screen and its Settings row. `BrowserReading` lets a browser or a new phone read the history with the user's password: behind the same unlock it reads the seed, checks it against the account's key check, derives the login and unlock keys from the typed password and the account's email (`PasswordKeys`, Argon2id) and stores the seed wrapped with the unlock key on the server. The phone keeps no record of it: the screen asks for the password right after a new account's word check and again whenever `GET /v1/account` says the server holds no wrapped key, as after a password reset. `PhoneUnlock` opens the history in a browser without the password: the browser's QR code is a `colota://unlock` link with its request and a one-time key, which opens a screen that names the browser; behind the same unlock it checks the seed against the key check and sends it sealed with AES-GCM under that key. `ColotaKeys` keeps the seed and its block key sealed by Android Keystore keys. `LiveSharing` shares the phone's location through a link for 1, 8 or 24 hours. The server draws the link's ID and the phone a 32-byte key that only the link carries; `LiveLinks` keeps both in `SecureStorageHelper`, out of backups. The phone stops sending once the hours the user chose are over by its own clock, whatever end the server names. Each minute `LiveBlocks` seals the points recorded since the link's last block under that key, with their time and position only, and only points recorded after the link was created. Sealed bytes wait in memory until the server answers for them, so a lost answer stores no point twice. A 404 or 401 (the phone was removed) ends a link on the phone too. The tracking notification says until when a link runs and offers Stop sharing (`LiveLinkEndReceiver`); stopping tracking in the app ends the links after asking, any other stop lets them run out without new points. The recording phone syncs the named places with the account's list, which the server keeps sealed under the block key. The merge runs in JS (`utils/placeSync`): it reads the server's list, the list this phone last synced, kept in `colota_places`, and its own, puts the phone's changes since the synced list on top of the server's (without a synced list, with a server behind it or with one that holds no list, it only adds the places the server lacks) and stores the result against the version it read, starting again when another writer came first. It runs when History opens, at most once a minute, and after every save in the place editor, and follows offline mode and the sync condition (`SyncGate`). A change the app couldn't send goes up with the next Colota Server pass (`AccountPlaces.push`), but only while the server still holds the synced version; otherwise it waits for the next merge in the app. Unpairing and a restore drop the synced list, so the next sync joins the phone's places with the account's and deletes none. `MapLayers` reads the map layers an admin added and keeps them with the one picked on this phone in `SecureStorageHelper`, out of backups, since a layer's address can hold an API key. The Dashboard, History and Trip detail ask for them at most once a minute when they open and keep the last ones without an answer. Every request to Colota Server names `Colota` as its User-Agent, since Android's own names the phone's model and build. `strictJson` (`format/StrictJson.kt`) reads the server's answers, a block's header, a trash entry and the trip edits: it takes only JSON as RFC 8259 has it, nested at most 64 deep, because Android's parser also reads comments, single quotes and text after the end. The byte formats are in `apps/server/FORMATS.md`, the routes in `apps/server/API.md`.

### NetworkManager

HTTP client. Sends each request and maps failures to a result; it asks `NetworkMonitor` whether a network is available first. `RequestBuilder` opens the connection and sets headers and body, `ResponseReader` turns the reply into a result, and `EndpointUrl` resolves URL variables. Endpoint policy (HTTPS-for-public, private host detection) is delegated to `UrlSafety`.

Every request uses its own connection: it sends `Connection: close` and closes the response before disconnecting, so Android releases the connection at once instead of keeping it in its pool.

For mTLS-protected endpoints, builds the `HttpsURLConnection` with a custom `SSLSocketFactory` supplied by `ClientCertSslContextProvider` (per-instance, never `setDefaultSSLSocketFactory()` - the override is scoped to outbound location sync, not the whole process).

### NetworkMonitor

Network state for the sync conditions and the profile Wi-Fi conditions. Caches connectivity checks and detects unmetered connections and VPN status. `connection` publishes changes to the default network, which send a missed or failed upload. SSID detection needs a location-flagged network callback, which is attributed as location access, so it is registered only while the sync `wifi_ssid` condition is active; profile conditions read the name through a one-shot probe (`WifiNameReader`) when the network changes, and the places sync reads it the same way when History opens. `SyncConditions` holds the sync condition rule the tracking service and the places sync share. Connected Wi-Fi is tracked separately with a plain (unflagged) Wi-Fi-transport callback, so the profile conditions also see the network under a VPN.

### UrlSafety

HTTP endpoint policy: HTTPS is required for public hosts, HTTP is only allowed when the host resolves to a private/local address (loopback, RFC 1918 site-local, link-local, or CGNAT 100.64.0.0/10). Resolves hostnames via `InetAddress` so server.local-style mDNS names work. The lookup runs on every call, so a host that stops resolving to a private address is no longer trusted for plain HTTP after a network change. Pure validation with no transport state, also exposed to the JS bridge for pre-save endpoint checks. Colota Server is stricter (`isHttpsOrLoopback`): HTTPS, or plain HTTP only to `localhost` and `127.0.0.1`.

### ClientCertSslContextProvider

Builds the cached `SSLSocketFactory` used for mTLS. The key managers are supplied by `DynamicKeyManager` so the cert source can be swapped without rebuilding the SSL context; trust managers come from a `CompositeX509TrustManager` that layers an optional user-imported CA on top of Android's system roots. Includes a lazy migration: legacy PKCS12 + password material in `EncryptedSharedPreferences` (if any) is unwrapped into Android Keystore the first time the provider builds a factory or the Settings UI calls `runMigrationIfNeeded`. Legacy storage is wiped only on permanent failures (bad blob, wrong password, PKCS12-shape errors); transient failures (AndroidKeyStore unavailable, OOM) leave legacy data so the next request can retry.

### DynamicKeyManager

`X509KeyManager` that resolves the active client cert at TLS handshake time from one of two sources: an alias stored in Android's system **KeyChain** (private key stays in the OS / hardware, app never sees the bytes) or a `.p12`-imported entry in **Android Keystore** (key sealed under the app's UID, hardware-backed where available). The resolved alias is cached and invalidated alongside the `SSLSocketFactory` cache, so cert swaps take effect on the next request without an app restart.

### CompositeX509TrustManager

`X509TrustManager` that accepts a server chain if **any** delegate accepts it. Used to layer a user-imported private CA on top of the system trust store without losing system CA validation - additive trust, not pinning.

### GeofenceHelper

Manages pause zones using the **haversine formula** for distance calculations. Reads geofences directly from SQLite on each lookup. The service tells zones apart by row ID, since an import can leave two zones with the same name.

These settings decide what happens inside a geofence:

- **Don't record in zone** (`pauseTracking`) - Stops saving locations inside the zone. Syncing goes on. GPS continues running to detect exit.
- **Turn GPS off on WiFi** (`pauseOnWifi`, WiFi pause) - Stops GPS entirely when connected to an unmetered network (WiFi/Ethernet). Implemented via `ConnectivityManager.NetworkCallback`, which fires immediately on network availability changes. An active network counter handles devices with multiple simultaneous unmetered networks - GPS only resumes once all of them are gone, after a short debounce.
- **Turn GPS off without movement** (`pauseOnMotionless`, motionless pause) - Stops GPS after the device has been still for the configured per-zone dwell window (default 1 minute). Stillness is detected by `RawSensorMotionDetector` (batched accelerometer variance + parallel SIG_MOTION); any motion above the variance threshold resets the timer. The same detector fires GPS resume when movement returns. A hold restored after a service restart starts the detector from a STATIONARY baseline, because a fresh detector starts in MOVING and only a MOVING edge releases the hold.

A per-zone **stationary heartbeat** records a point at the geofence center at a relaxed interval while paused. The point is a synthetic fix, so no GPS wake is required. The save is unconditional and transmission goes through `SyncManager.queueAndSend`, so offline mode and sync conditions gate the upload without dropping the recording. It fires once on zone entry; restoring a zone after a service restart schedules the interval without recording, so repeated restarts cannot stack duplicate points. Configured via `heartbeatEnabled` and `heartbeatIntervalMinutes` per geofence.

Separately, a **Stationary tracking profile** drives its own heartbeat via `StationaryHeartbeatScheduler` (an allow-while-idle alarm delivered through `StationaryHeartbeatReceiver`): a still device produces no passive fixes, so it wakes at the profile's interval, requests a real GPS fix and records it through the normal path.

Leaving a zone takes two fixes in a row further out than the radius plus their own accuracy (`GeofenceDeparture`), so one wild fix, often the first after WiFi drops, cannot end the pause at home. The first of the two waits in memory and is saved after the anchor point when the second confirms it, unless the accuracy filter would drop it. While it waits, the filters keep judging by the fix before it, so a stray one cannot get the next good fix at home dropped. If no second fix has come after a minute, the service requests one, also during a hold, so a short outing on a long interval isn't lost. A requested fix only confirms and is not saved, so the distance filter goes on measuring from the first one. If that finds nothing, the pause watchdog asks again, except during a hold. The zone heartbeat skips that minute, or its point would land inside the departure. One fix is enough when the zone was deleted, no longer pauses or got another circle. The anchor point and the fixes saved with it are all stored and queued before the first send, so a server that cannot be reached does not hold up the rest.

When both WiFi and motionless pause are enabled, GPS only resumes when both conditions clear - WiFi disconnected **and** motion detected. Changes made in the editor take effect immediately even when already inside the zone, via `applyZoneSettingsIfChanged` on the next zone recheck.

`getEnabledRegions` reads every enabled geofence, pausing or not, for the report. It answers null when the read fails, so the caller keeps its state instead of seeding it again.

### GeofenceTransitions

Which enabled geofences the device is in, for reporting only: pausing never reads it, so the report cannot move a pause. Enter is the first fix within the radius. Leave follows the same rule as the end of a pause, with a count of its own per geofence (`GeofenceDeparture`), and is dated by the first of the two fixes. The report counts streamed fixes only. The state is a JSON map of geofence id to inside under the `geofence_state` setting, so a restart neither repeats an enter nor misses a leave; a geofence missing from it is seeded silently, which covers turning the report on and creating a zone where the device stands. `loadConfigFromIntent` restores it while the report is on and clears it while it is off. During a WiFi or motionless hold no fixes arrive, so the leave lands on the first fix after GPS resumes. Heartbeat and anchor points sit at a zone centre and take their names from `namesAt`: the enabled geofences whose radius holds that centre. The two fixes that end a pause take their names the same way, from their own position. A hold that began before the report saw a fix still names its zone. `evaluate` returns the enters and leaves of a fix. With Send enter and leave events on (`ServiceConfig.reportsTransitions`), `FixRecorder` turns each into an OwnTracks transition built from the payload of the point it happened at. It hands them to `SyncManager.queueTransitions` together with the save of that fix's points. The events go into the `transitions` table first, so an app killed while the points wait on a slow server keeps them. Then the points are saved, instant mode sends them, and a flush sends the events. No pass sends an event in the meantime. `TransitionSender` sends them, oldest first, after the location rows of a pass that neither stopped nor hit the batch cap: one POST each for a field-mapped endpoint, one request with an empty `locations` for an Overland batch. `SyncManager` learns the switch through `updateConfig`; while it is off, or the format has no shape for events, the waiting ones are dropped, so they cannot fail every pass.

### ProfileManager

Evaluates tracking profile conditions and switches GPS settings automatically. Supports eight condition types: charging, Android Auto / car mode, Bluetooth device, Wi-Fi (any network), Wi-Fi network (named SSID), speed above threshold, speed below threshold and stationary. Uses averaged speeds (`ProfileSpeeds`), deactivation delays (hysteresis) to prevent rapid toggling, and priority-based resolution when multiple profiles match. A switch hands the service the profile's interval, distance, sync interval and accuracy threshold; the service keeps the threshold outside `ServiceConfig`, so a switch to the defaults clears it and the global filter applies again.

`ProfileSpeeds` keeps a rolling buffer of the last speeds. A speed profile whose accuracy threshold is looser than the global filter gets a buffer of its own there and judges its condition on it alone: every speed the global buffer takes, plus the chip speed (taken before `applySpeedFallback`) of each fix the global filter drops but its threshold accepts, read before the filters that judge the position and not in a pause zone. A new buffer starts with the global speeds.

The stationary condition is decided by the fixes and never by a timer. `StationaryDetector` tracks a run of consecutive fixes below 0.3 m/s and the verdict is reached by the fix that completes the window, so a stream that stops delivering cannot produce one. A gap restarts the run unless it is within three times the previous gap, or 60 seconds if that is larger, and no gap over 15 minutes is ever tolerated. Calibrating on the previous gap keeps a sparse Doze cadence usable while a fast stream that goes quiet is treated as unobserved time rather than stillness; the window length deliberately plays no part, or a long window would license a long blackout. When the motion sensor fires while the device is stationary, the verdict ends and the next one needs a full run again. Motion before a verdict does not restart the run.

### ProfileHelper

Database access layer for tracking profiles and trip events. Maintains a `TimedCache` of enabled profiles (30s TTL) ordered by priority then id, so equal priorities go to the older profile, and provides CRUD operations plus trip event logging.

### ConditionMonitor

Monitors whether the phone is plugged in via `BroadcastReceiver` (a phone held at a charge limit counts), Android Auto connection via the `CarConnection` API, Bluetooth device connections through `BluetoothDeviceMonitor`, an ACL `BroadcastReceiver` (seeded from the A2DP and headset profile proxies on every monitor start, since ACL broadcasts report changes only; a device on neither profile is seen at its next connect), and Wi-Fi transport changes from `NetworkMonitor`, reading the network name one-shot when a named-network profile needs it: on every Wi-Fi network that comes or goes and when Location comes back on, because a name read while Location was off is blank. Forwards state changes to `ProfileManager` for condition evaluation.

### ProfileConstants

Centralized constants for condition type strings (`charging`, `android_auto`, `speed_above`, `speed_below`, `stationary`, `wifi_any`, `wifi_ssid`, `bluetooth_device`), event types (`activated`, `deactivated`), cache TTL, speed buffer size, and minimum interval.

### SecureStorageHelper

Wraps Android's `EncryptedSharedPreferences` for encrypted credential storage (AES-256-GCM for values, AES-256-SIV for keys). Stores Basic Auth passwords, Bearer tokens, custom headers, and the user-imported server CA (public cert, no key material). Client certificate private keys live in Android Keystore instead, not here - see `ClientCertSslContextProvider`.

For backups, two `internal` methods support the export/import flow without exposing plaintext secrets to other modules:

- `exportPlaintextForBackup()` - returns the BACKED_UP_KEYS as a `Map<String, String>` for inclusion in the encrypted backup container.
- `importPlaintextFromBackup(secrets)` - clears all BACKED_UP_KEYS, then writes those of them the map holds and ignores every other key, in a single sync `commit()`. Throws on commit failure so the restore path can report `SECRETS_PARTIAL`.

### Other modules

| Module | Purpose |
| --- | --- |
| `MainActivity` | The React Native activity. Drops the link it was once started with when Android reopens it from Recents, or React Native would open that link again. Refills `DisplayMetricsHolder` from itself after create and every configuration change, because React Native reads the phone's display metrics and would measure text on an external display (DeX) at the wrong density. On create it also passes the current dark or light theme to React Native, which keeps running with the tracking service after the activity is gone and would miss a theme switch made meanwhile |
| `LocationBootReceiver` | Auto-restarts tracking after device reboot |
| `AlarmScheduler` | Shared one-shot wake-up alarm used by the geofence heartbeat, the stationary heartbeat and the tracking watchdog. `setAndAllowWhileIdle` fires through Doze without `SCHEDULE_EXACT_ALARM`, at the cost of being inexact, so every interval built on it is a minimum and not a schedule. Floors the delay at 60s, and each alarm needs its own request code. Whoever handles a tick re-arms the next one |
| `GeofenceHeartbeatScheduler` / `GeofenceHeartbeatReceiver` | Wakes the service for the zone heartbeat while paused in a geofence. Replaced a coroutine delay, which stopped counting while the phone slept |
| `TrackingWatchdogReceiver` | Fired by `TrackingWatchdogScheduler` - restarts the service when the user still wants tracking but none is running, or the one that exists was never started. Where Android refuses a background start it posts a resume notification instead, and records when notifications are denied too. Without the location permission it turns tracking off, with a notification and a status for Colota Server |
| `TrackingWatchdogScheduler` | Arms a 15min `setAndAllowWhileIdle` alarm for as long as tracking is wanted, re-armed by each tick and cancelled on stop; a start refused because location services are off re-arms it at 5min instead. Distinct from the in-service pause watchdog, which dies with the service it would have to watch. Doze defers these alarms, so the interval is a minimum |
| `LiveLinkEndReceiver` | Not exported. The tracking notification's Stop sharing action: marks every live link as ended and queues `LiveEndWorker`, which tells the server |
| `MotionStateDetector` / `RawSensorMotionDetector` | Single detector behind a `MotionState { STATIONARY, MOVING }` interface. Backed by 30s-batched accelerometer variance (hysteresis: > 0.30 m/s² for 3s -> MOVING; < 0.15 m/s² for the configured per-zone dwell -> STATIONARY) and parallel `TYPE_SIGNIFICANT_MOTION` as a fast-path for sharp events. Fans out to both motionless-pause and stationary-profile exit consumers via one callback site in `LocationForegroundService.onMotionStateChange`. |
| `DeviceInfoHelper` | Device metadata and battery status with caching |
| `FileOperations` | File I/O, sharing via FileProvider, and clipboard access |
| `PayloadBuilder` | Builds outgoing JSON payloads (field-mapped, Overland batch envelope, Traccar JSON) and extracts envelope custom fields. `inregions` is a canonical key, so it stays on the Overland feature instead of lifting to the envelope |
| `ServiceConfig` | Centralized configuration data class |
| `TimedCache` | Generic TTL cache used for queue count, device info, profiles, and network state |
| `BuildConfigModule` | Exposes the version name, version code, flavor and device language to JS, plus `getSystemPalette` - the Android 12+ wallpaper tonal steps as `#RRGGBB` hex, null below API 31 - and the in-app language through AppCompat's per-app locale API: `getAppLanguage` (the pick and the language in use) and `setAppLanguage`. `MainActivity` handles `locale` and `layoutDirection` itself, so a switch does not recreate it, and native text is read through `util/AppLanguage`, because below Android 13 AppCompat localises activities only |
| `AppLogger` | Centralized logger - always active, all tags prefixed with `Colota.` for logcat filtering |
| `CrashReport` | Saves the last crash to `last-crash.txt` in app storage, also while file logging is off. Within one process the first saved exception stays, because later ones are often its result. A JavaScript error the process survives is replaced by a later crash. `FileLoggerInitializer` calls it before the previous handler. Messages and the thread name are redacted before they are written. A log export puts the report before the log, and deleting the log deletes it. ANRs and native crashes are not covered |
| `JavaScriptErrorHandler` | Gets every fatal JavaScript error of a release build from React Native. It saves the crash report and closes the screen, but keeps the process, because the tracking service runs in it. An exception from native code is thrown on and ends the app |
| `AutoExportWorker` | WorkManager `CoroutineWorker` enqueued by `AutoExportAlarmReceiver` - performs the export (chunked writes to a per-run temp file, foreground service, retries) and re-arms the next alarm in `finally`. `ExportFolder` copies the file into the chosen folder, verified by bytes written, and runs the retention cleanup |
| `AutoExportAlarmReceiver` | Broadcast receiver fired by AlarmManager at the configured time - hands off to `AutoExportWorker` because the receiver's 10s budget can't run an export |
| `AutoExportScheduler` | Arms `AlarmManager.setAndAllowWhileIdle` for the next configured wall-clock time. Called on enable, by the alarm receiver on every fire, after each worker run, after schedule edits and on boot |
| `AutoExportConfig` | Typed data class wrapping auto-export settings (interval, time-of-day, weekday, day-of-month, enabledAt) from the SQLite settings table with validation, `isExportDue()` and `nextExportTimestamp()` |
| `ExportConverters` | Native CSV/GeoJSON/GPX/KML serialization for "Export all" (flat, streamed via `exportToFile`). In-memory, streaming, and file-based interfaces. `TripConverters` writes the per-trip / multi-select export (`convertTrips`, reached through the `exportTripsToFile` bridge), and `ExportFilenames` names auto-export files and picks the ones retention deletes |
| `ShortcutHandlerActivity` | Transparent activity handling app shortcut intents (start/stop tracking) without UI. Delegates to the shared `TrackingControl` helper |
| `TrackingControlReceiver` | Exported broadcast receiver for automation apps - `com.Colota.action.START_TRACKING` / `STOP_TRACKING` start or stop tracking from saved settings. Delegates to `TrackingControl` |
| `TrackingControl` | Shared start/stop tracking actions used by both triggers above: reads config from DB via `ServiceConfig.fromDatabase()`, starts the foreground service and fires the started event; stop is routed through the service so `stopForegroundServiceWithReason` runs |

## React Native layer

### Screens

| Screen | Purpose |
| --- | --- |
| `DashboardScreen` | Full-bleed map with no header. One banner slot under the status inset for a missing permission, location services off or a critical battery, and a docked card over the bottom edge: the tracking state line, the interval row (fix cadence with the sync cadence under it, from the active profile or from settings; a zero sync interval reads as instant, offline mode replaces the sync cadence) and the server row. The Start/Stop pill and the Route toggle float above the dock. Nothing polls: it reads on focus and takes the rest from events |
| `SettingsScreen` | The hub, a tab of five grouped lists: Tracking (Connection, Tracking & sync, Tracking profiles), Display, Data, Help and About. Two rows carry live state through the derivation their target screen opens with (`serverState.describeServer`, `profileRow.profileStateLabel`); every other sub is a stored value, an on-disk fact or the nouns inside the screen, computed by `utils/settingsRow` |
| `ConnectionScreen` | The server hub: a sync state line from `utils/serverState`, offline mode, the endpoint (saved on blur), Test connection, and rows to Request format, Authentication and Client certificate |
| `TrackingSyncScreen` | GPS interval, distance filter, accuracy threshold and sync strategy preset |
| `AppearanceScreen` | Theme, wallpaper colors on Android 12 and up, unit system, time format and custom map tile URLs (light and dark, https for public hosts and http only for private ones) |
| `ApiSettingsScreen` | Route **Request Format**. Backend template as a row opening the picker, HTTP method and Dawarich mode as radio rows, and the field mapping |
| `BackendTemplateScreen` | The eight backend templates as radio rows, each stating what it sends, returning the choice with `popTo` and `merge`. Eight options that each need a sentence do not fit inline on a form screen |
| `AuthSettingsScreen` | Authentication method as a radio group (None, Basic auth, Bearer token) with never-echoed secrets, and custom HTTP headers |
| `MtlsSettingsScreen` | Client certificate (device store pick or PKCS12 import into the Android Keystore) and the trusted server CA, each with a state line from `utils/certificateState` |
| `GeofenceScreen` | Pause zones as rows over a map. Create geofence opens `PlaceZoneScreen`; deletion happens in the editor |
| `GeofenceEditorScreen` | Every property of a zone under a `PlaceCircleMap` that opens `PlaceZoneScreen`. `GpsWhilePausedSheet` holds what turns GPS off, and leaving with unsaved changes asks first |
| `PlaceZoneScreen` | Picks a zone coordinate on a map that also shows the other zones, and passes it to the editor with `popTo` and `merge`. A new zone starts here, so the editor opens after it |
| `PlaceEditorScreen` | Names a place from a stay, filled in from the geofence around it (`utils/zonePlace`), or renames or deletes one: name, radius chips and `PlaceCircleMap`, written to the `places` table through `utils/placeStore`, then synced with Colota Server through `utils/placeSync` |
| `TrackingProfilesScreen` | One card: a state line naming the profile in force (or what applies instead), then a row per profile in evaluation order reading as a rule, each with its enabled switch |
| `ProfileEditorScreen` | The rule as a live sentence, then Condition, Profile (name, priority), Tracking while active and Switching, with inline validation and a Save button |
| `LocationHistoryScreen` | One day at a time: the day as the app bar's title (`DayHeader`: chevrons, a tap opens the calendar dialog, which also leads back to today) over the track on `TrackMap`, with `DaySheet` pulled over it. A trip or stay picked on the map or in the sheet opens its row and is fitted into the part of the map left free. A tapped point docks its card (delete, note) in place of the sheet, an empty day its next step. Long-press on a trip turns the header into a contextual action bar for export, merge and delete. Hardware back clears the pick, then lowers a full list, then leaves the screen. Export of the day and the summary live in the header |
| `PointsScreen` | Route **Points**, opened from the sheet in Location History with the day's points: `LocationTable`, whose row tap goes back with `popTo` and `merge` and shows the point on the map |
| `TripDetailScreen` | A trip stepper (swatch, name, date and times) over the trip's map, where a tapped point docks its card for split and note; a ledger of distance, duration, speed, points and elevation, then the speed and elevation charts; export and delete in the header |
| `LocationSummaryScreen` | A period stepper (week or month) over a ledger of distance, trips, active days and average, and the period's days as rows that open the day in Location History; each period is read from the daily stats on its own, since a year or all time would walk every row |
| `ExportImportScreen` | Export all locations through the native converters, and import a file with automatic format detection, a dedup preview and the choice to queue the points for upload |
| `ImportAppsScreen` | Route **Import Apps**. The apps whose export Colota reads (Google Timeline, Dawarich, GeoPulse, Reitti) as rows naming the file each hands over |
| `ImportAppScreen` | Route **Import App**. One app's numbered steps for getting its export onto the phone, then Choose file, which picks the file and returns it to Export & import with `popTo` and `merge` for the usual preview |
| `AutoExportScreen` | Configure scheduled auto-export: directory, format, frequency, time of day, weekday or day-of-month, export range and file retention |
| `OfflineMapsScreen` | Download and manage offline map areas - the viewport as the bounding box with a live estimate, one download at a time with progress the screen picks up again on return, re-download and delete, a Map style changed mark |
| `DataManagementScreen` | Database ledger, manual flush, compaction, deletes by sync state or age |
| `BackupRestoreScreen` | Create or restore a password-encrypted `.colota` archive of all data, with strength meter and no-recovery confirmation |
| `SetupImportScreen` | Confirmation screen for `colota://setup` deep link imports |
| `ShareSetupScreen` | Bundles selected config categories into a `colota://setup` link to share; credentials opt-in |
| `LoggingScreen` | Records a log file and saves it as one file: capture state, the toggle, and the save and delete actions, which are absent while the file is empty |
| `LogPreviewScreen` | Reads the recorded file, or the system log while recording is off. Newest first, search, and a single-select severity floor whose chips carry their own counts |
| `AboutScreen` | The app's icon and name over the version with its build code, then the privacy policy, licence and source links and the copyright notice; map credits stay on the map's own dialog |

### Services

| Service | Purpose |
| --- | --- |
| `NativeLocationService` | TypeScript bridge to the native `LocationServiceModule` with typed methods for all native operations |
| `MtlsService` | Thin TypeScript wrapper over the native `MtlsBridgeModule`: client certificate and server CA import, pick, clear and info, plus `testEndpoint` for Test connection |
| `LocationServicePermission` | Sequential Android permission requests (fine location → background location → notifications → battery exemption). Calls made while one runs share its answer |
| `ProfileService` | Thin wrapper over `NativeLocationService` for tracking profile CRUD and trip event queries |
| `SettingsService` | Bridges UI state to native SQLite with type conversion (seconds↔ms, objects↔JSON) |
| `BackupService` | Thin TypeScript wrapper over the native `BackupServiceModule` exposing `pickBackupDestination`, `pickBackupSource`, `createBackup`, `restoreBackup`, `applyRestore`. Surfaces typed `BackupErrorCode` strings for screen-side messaging |
| `ImportService` | Thin TypeScript wrapper over the native `ImportServiceModule` exposing `pickImportSource`, `importLocationsFromFile`, `commitImport(asQueued)`, `cancelImport`. Returns a typed `ImportPreview` with format, counts, date range, and `canQueueForSync` so the UI can gate the queue-for-sync button |
| `modalService` | Centralized alert and confirm dialogs via `showAlert()` and `showConfirm()` |

### Map components

The app uses [MapLibre GL Native](https://github.com/maplibre/maplibre-react-native) (`@maplibre/maplibre-react-native`) for GPU-accelerated map rendering. The default tile server is a self-hosted instance at `maps.mxd.codes` serving OpenMapTiles-compatible vector tiles. A custom tile server URL can be configured in Settings - see the [tile server guide](../guides/tile-server.md). No API tokens required. Fully FOSS-compatible.

| Component | Purpose |
| --- | --- |
| `ColotaMapView` | Shared base map wrapping MapLibre's `Map` with the light or dark style URL, a compass that shows while the map is turned or tilted and `MapAttribution`. It mounts the map once the style URLs are read, so a phone with its own tile server doesn't load the default style first. With `layers` it shows the picked layer of the paired Colota Server through `useMapStyle` and `MapLayersButton` at the top right |
| `MapLayersButton` | Opens a `BottomSheet` that switches the map between the basemap and the server's layers, only there when the server has any |
| `MapAttribution` | The credits button and its dialog. Credits come from each source in the style or its TileJSON; a custom server that publishes none is credited by its host. A credit opens only an https link, any other shows as text |
| `DashboardMap` | Live tracking map with user marker, accuracy circle, today's track (its visibility is the screen's Route toggle, the map only draws it), geofence polygons with labels, follow-me until the user pans, then a centre button in the disc column. Frames the last known fix, or the zones when there is none |
| `TrackMap` | Location history map: trip-colored track segments over a casing layer, a focused trip drawn wider while the rest dim, 48 dp point hitboxes, a day's points only from close up (one with a note always), fit-to-day and fit-to-trip bounds, and each stay as a numbered ring (`StayLayers`) with a named place's name under it. A tap on a ring picks the stay, even with a point or line below. A trip end a stay stands on is left out, and the rings at both ends of a focused trip stay bright. Selection, focus and the picked stay are props; it draws no popup or legend |
| `MapSheet` | A list over a map in three positions (down, half, up), pulled by its header or, until it is up, by the list. `useMapSheet` holds the position for the screen, whose map needs to know how much is covered, and opens the sheet half or up, whichever the user last moved it to |
| `DaySheet` | Location History's `MapSheet`: distance and trips of the day, the link to its points and `TimelineList` |
| `CalendarPicker` | Day, month and year panes inside `DayPickerModal`, dot indicators for days with data, per-day stats spoken by the cell |
| `LocationTable` | The day's points newest first with a frozen time column beside a horizontally scrolling pane; a Sync column when an endpoint is set; a row tap opens the point on the map |
| `TimelineList` | The day's stays and trips in time order in one card: `StayRow`s (ring with the place number, the place's name or Place N, time range, duration) and `TripRow`s (swatch, number, time range, distance, duration, speed), both on `TimelineRow`. A tap shows the trip or stay on the map and opens its row with its action: Trip detail, Name this place or a ⋮ with Edit and This wasn't. Trips have controlled selection: long-press enters, tap toggles; stays are off while selecting; the screen owns the action bar, export, merge and delete |
| `GeofenceLayers` | Shared geofence rendering (fill polygons, stroke outlines, labels) used by DashboardMap, GeofenceScreen, PlaceZoneScreen and PlaceCircleMap |
| `PlaceCircleMap` | The map of the place editor and the geofence editor: the circle in `primary`, fitted again on every radius change. In the geofence editor it also shows the other zones, and a tap opens `PlaceZoneScreen` |
| `UserLocationOverlay` | User position dot with accuracy circle, used by DashboardMap, GeofenceScreen and PlaceZoneScreen |
| `ZoneCenter` | Cross at the center of the zone being edited, used by PlaceZoneScreen and PlaceCircleMap |
| `MapCenterButton` | Reusable button overlay to re-center the map |

`OfflinePackManager.ts` handles the offline maps feature:

| Export | Purpose |
| --- | --- |
| `createOfflinePack` | Creates a MapLibre offline pack for a bounding box at z8-14 |
| `loadOfflineAreas` | Fetches all stored packs from MapLibre's `OfflineManager` and returns status info (size, complete, active) and each pack's bounds |
| `subscribeOfflinePack` | Re-attaches progress and error listeners to a pack native reports active and returns its status. Never call it on an inactive pack: observing one re-activates it |
| `pruneOfflineAreaBounds` | Drops sidecar entries whose pack is gone, in one write |
| `deleteOfflineArea` | Unsubscribes, pauses, and deletes a pack; resets the tile database when the last pack is removed to reclaim OS storage |
| `willExceedTileLimit` | Estimates whether an area would hit the 100k-tile cap before downloading |
| `estimateSizeLabel` / `estimateSizeBytes` | Pre-download size estimates using per-zoom tile counting and per-tile byte averages |
| `loadOfflineAreaBounds` / `saveOfflineAreaBounds` / `removeOfflineAreaBounds` | Persist area metadata (style URL and completion time; the extent comes from the pack) to the native SQLite settings table |

Supporting utilities in `mapUtils.ts`:

| Utility | Purpose |
| --- | --- |
| `lerpColor` | Linearly interpolates between two hex colors by factor `t` - used by `getSpeedColor` |
| `getSpeedColor` | Returns a theme-aware color for a given speed (m/s) using green→yellow→red interpolation |
| `createCirclePolygon` | Generates a 64-point GeoJSON `Polygon` approximating a circle on Earth's surface (for meter-based geofence radius) |
| `buildTrackSegmentsGeoJSON` | Creates per-segment `LineString` features with pre-computed speed colors for data-driven styling |
| `buildTrackPointsGeoJSON` | Creates `Point` features with speed, timestamp, accuracy, and altitude properties |
| `buildGeofencesGeoJSON` | Creates fill polygons and label points for geofence visualization |
| `computeTrackBounds` | Computes the bounding box for a set of track locations |

### Utils

| Utility | Purpose |
| --- | --- |
| `logger` | Environment-aware logging - suppresses debug/info console output in production via `__DEV__`, always logs warn/error to console. All levels are always captured in a ring buffer (`MAX_BUFFER_SIZE`, 2000 entries) which the Logging screen previews and `logExport.buildAppLog` formats into `AppFileLogger`'s own line shape for the exported file |
| `logExport` | Parses native log lines into `MergedLogEntry` and builds the two halves of an export. A line matching neither the file nor the logcat shape is a continuation and inherits the time and level of the line above it, so a stack trace filters and sorts with the throw it belongs to. `buildExportHeader` writes the version, flavor, device and capture window; `buildAppLog` writes the ring buffer with an `APP_LOG_COVERAGE` marker at its first line, because the buffer spans one process while the recorded file spans restarts |
| `unhandledRejections` | In a release build, logs a promise rejection nothing caught: the error's name, its message without URLs and the first five stack frames. A native error logs its code or Java class instead of the message, which can name the server |
| `LogExportMerger` (Kotlin, `util/`) | Interleaves the app log into the recorded segments by timestamp while streaming them to the SAF document, so an export is one timeline and never holds a multi-megabyte file in memory. The merge is native because the segments are copied natively and the bridge only hands JS a capped tail of them, so a JS-side merge would truncate the file it completes |
| `geo` | Haversine distance, speed/distance/duration/time formatting with configurable unit system (metric/imperial) and time format (12h/24h), auto-detected from locale on first use |
| `exportConverters` | Export-format metadata (labels, icons, extensions, MIME types) for the export UI. Serialization itself is native - see `ExportConverters.kt` |
| `timeline` | `timelineOf` cuts a day into stays and trips through `dayEntriesOf` in `packages/shared/src/stays.ts`, numbers each stay with `placeNumbers` and names it with `placeAt`, as Colota Server's browser does |
| `placeStore` | Reads the named places through `placeListOf` in `packages/shared/src/places.ts` and changes them: read, change, store against the text it read, again from the new read when another write came first, three times at most, and never over a list it can't read |
| `placeSync` | Syncs the named places with Colota Server on the recording phone: the phone's changes since the last synced list go on top of the server's, so the phone wins where both changed a place |
| `tabNavigation` | `switchTab` rebuilds the stack for the tab bar: the first Dashboard plus at most one other tab, so maps from earlier switches are closed |
| `trips` | Trip segmentation via time-gap detection (15-min threshold), dropping segments whose bounding box spans under 100 m so stationary heartbeat runs do not become trips, plus distance computation, trip stats (avg speed as distance over elapsed time, elevation gain/loss), the chart series (speed in buckets of equal time, elevation in buckets of equal distance), and trip color assignment. Elevation is smoothed over a time window before accumulating, since raw altitude swings between fixes overstate the climb. Manual `trip_boundary_overrides` take priority over the gap threshold, and a segment abutting a forced split is exempt from the 100 m filter so an explicit edit is never silently dropped. A point without a stored speed gets one for the chart and the peak from `displaySpeeds` in `packages/shared/src/speed.ts`: distance over time to the latest point at least 30 s earlier, left out past 400 m/s. It is for display only and never stored, exported or uploaded. The speed the service works out for a live fix without one (`applySpeedFallback`, from the previous fix 1 to 60 s back) is stored. The segmentation and distance live in `packages/shared/src/trips.ts`, which Colota Server's browser view imports from source; `getDailyStats` in `DailyStats.kt` mirrors them for the calendar and summary, and `fixtures/trips` holds the cases both replay |
| `dashboardState` | Pure functions behind the Dashboard: `pickBannerCondition` ranks the one banner slot (location grant, background grant while tracking, location services, battery), `describeState` turns tracking, pause and fix state into the dock's state line, `intervalLines` and `formatLastFix` |
| `settingsValidation` | URL validation and security checks for endpoint configuration |

### Hooks

| Hook | Purpose |
| --- | --- |
| `useLocationTracking` | Manages the foreground service lifecycle, native event subscriptions and location state. On app foreground it reconciles the user's intent against real service liveness and restarts a service that died or was never started. A settings change reaches the running service as one START, never a stop and a start, and the service keeps an active profile's values when it reloads |
| `useTheme` | Provides theme colors, mode, and toggle from ThemeProvider context |
| `useAutoSave` | Debounced auto-save pattern for settings screens |
| `useTimeout` | Managed timeout with automatic cleanup on unmount |

### State management

The app uses React Context for global state:

- **ThemeProvider** - Light/dark theme with system preference sync
- **TrackingProvider** - Single source of truth for tracking state, coordinates, settings and the active profile's name and id. Hydrates from SQLite on mount, restores the active profile's name and id from the running service on reconnect, and persists changes back through `SettingsService`.

### Data flow

```text {title="Data flow"}
User taps "Start" → TrackingProvider.startTracking()
  → NativeLocationService.start(config)
    → LocationServiceModule.startService(config)
      → LocationForegroundService starts
        → GPS fix received
          → FixRecorder.saveFix()
            → DatabaseHelper.saveLocation()
            → LocationServiceModule emits "onLocationUpdate"
              → NativeEventEmitter → useLocationTracking → UI updates
            → SyncManager.queueAndSend()
              → NetworkManager.sendToEndpoint()
```

## Shared package

`packages/shared` is the single source of truth for:

- **Colors** - `lightColors` and `darkColors` objects with all theme colors
- **Typography** - `fontFamily` ("Inter") and `fontSizes` scale
- **Corner radii** - the `radius` scale
- **Spacing and sizes** - the `space` grid, the `size` extents of controls and icons, and `STATE_LAYER_ALPHA` for pressed states
- **Types** - `ThemeColors` interface and `ThemeMode` type
- **Links** - the repository, issues, discussions, releases, privacy policy, support and store URLs, used by the app's Settings and About screens and by the docs navbar, footer and landing page
- **Setup links** - the values a `colota://setup` link may carry (API templates, HTTP methods, Dawarich modes, accuracy modes, sync conditions, auth types, profile conditions, Overland batch bounds) and its encoding, used by the app's importer and share screens and by the docs link generator

The mobile app imports `@colota/shared`, which compiles TypeScript to `dist/` via `tsc`. The docs site reads the source files directly: `scripts/tokens.mjs` turns the tokens and links into CSS variables and Hugo data, and Hugo bundles `setupSchema.ts` into the link generator.
