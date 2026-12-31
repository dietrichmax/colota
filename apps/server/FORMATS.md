# Colota Server Formats

Colota Server stores location history that it cannot read. The phone encrypts every point with a key from the account's seed before upload, so the server only checks sizes, dates and ranges. This file describes those objects byte by byte. `fixtures/server/v2.json` holds a worked example of each and `fixtures/server/v2-invalid.json` broken blocks that every reader refuses.

## Basics

- **Base64** - the standard alphabet with padding. A value must be canonical: decoding and encoding it again gives the same text.
- **Frame** - parts joined with each part's length in front, as a 4-byte big-endian number.
- **Exact JSON** - a block header holds the listed fields in the listed order, without spaces, with numbers as plain integers. The server refuses any other form, so two JSON parsers can never read the same header differently.
- **JSON plaintext** - what a sealed status, list or trash entry holds: UTF-8 without a byte order mark. A reader takes any other bytes as a plaintext that doesn't open, and may do the same with JSON nested more than 64 deep.
- **Days** - UTC days since 1970-01-01. The server accepts days from 2000-01-01 to tomorrow.
- **Hash** - the SHA-256 of all bytes of a block.

## Seed and Keys

The first phone draws 32 random bytes, the seed. Everything else comes from it. Each key is 32 bytes of HKDF-SHA256 with the seed as input key material, an empty salt and this info:

| Key        | Info                  | Use                                                     |
| ---------- | --------------------- | ------------------------------------------------------- |
| `block`    | `colota/block/v2`     | Encrypts every block with AES-256-GCM                   |
| `keyCheck` | `colota/key-check/v2` | Stored by the server, so a reader can tell a wrong seed |

HKDF outputs with different info are independent, so `keyCheck` tells nothing about `block`. Every block gets a random 12-byte IV. AES-GCM with random IVs stays safe for 2^32 blocks under one key, which 10,000 blocks a day reach in over 1,000 years.

Whoever holds the seed can read and write the whole history. All keys are symmetric, so a quantum computer only halves their strength, and 256 bits stay out of reach.

## Recovery Words

The owner writes the seed down as 24 words of the [BIP-39 English list](https://github.com/bitcoin/bips/blob/master/bip-0039/english.txt) (2048 lines, SHA-256 `2f5eed53a4727b4bf8880d8f3f199efc90e58503646d9ff8eff3a2ed3b24dbda`). To get the words, append the first byte of the seed's SHA-256 and split the 264 bits into 24 numbers of 11 bits, most significant bit first. Each number is a word's position in the list, counting from 0. Reading them back refuses a word that is not in the list, a count other than 24 and a wrong checksum byte, and ignores upper case and any Unicode whitespace around and between words. BIP-39's own seed (PBKDF2 with a passphrase) is not used.

## Password

The password never leaves the device it is typed on. The browser and the phone turn it into 32 bytes with Argon2id (version 19, 65536 KiB, 3 passes, 4 lanes, no secret and no associated data):

- **Password** - its UTF-8 bytes after Unicode NFC normalization, so the same password typed on two keyboards gives the same key.
- **Salt** - the SHA-256 of the UTF-8 bytes of `colota/password/v1:` followed by the email address as typed, in lower case. The server takes ASCII addresses only, so this maps A-Z to a-z.

The login key is 32 bytes of HKDF-SHA256 with those 32 bytes as input key material, an empty salt and the info `colota/login/v1`. It goes as base64 wherever a route asks for the password, and the server hashes it like a password. The server refuses anything but base64 of 32 bytes there, so a typed password never gets stored. Because the email is the salt, changing an account's email needs the password again.

## Wrapped Seed

The password opens the seed, so a browser or a new phone gets the history without the words.

The unlock key is 32 bytes of HKDF-SHA256 with the same 32 Argon2id bytes as the login key, an empty salt and the info `colota/unlock/v1`. It never leaves the device, and the login key doesn't lead to it.

The wrapped seed is 60 bytes: a random 12-byte IV, the seed encrypted with AES-256-GCM under the unlock key and the 16-byte tag. The additional data is `frame(["colota/wrapped-key/v2", account])` with the account's 16 raw bytes, so a wrapped seed doesn't open for another account. A reader drops the seed when the tag doesn't match, which means a wrong password or a wrapped seed made with an older password or email, and when its `keyCheck` isn't the account's.

A wrapped seed opens only with the password and email it was made with, so changing either needs a new one, which the browser that changes them makes from the old one. Anyone who holds it, a database backup included, can guess passwords offline at one Argon2id run per guess, and a right guess opens the whole history. New Argon2id parameters come with new `login`, `unlock` and `wrapped-key` labels.

## Phone Unlock

A phone of the account opens the history in a browser without the password. The browser draws a random 32-byte one-time key and puts it into the link `colota://unlock?id=<id>&key=<key>`, which opens the app from a QR code through the phone's camera or, in a browser on the phone itself, from a button: `id` is the request ID the server gave, URL-encoded, `key` the one-time key as base64url without padding. Only the browser and the link hold the key, so the server never sees it.

The answer is 60 bytes: a random 12-byte IV, the seed encrypted with AES-256-GCM under the one-time key and the 16-byte tag. The additional data is `frame(["colota/phone-unlock/v2", id])` with the request ID as UTF-8, so an answer moved to another request doesn't open. The browser drops a seed whose `keyCheck` isn't the account's.

## Block

A block is `frame([header, iv, ciphertext])`: the header, a 12-byte IV and the AES-256-GCM ciphertext under `block` with its 16-byte tag. The additional data is `frame(["colota/block/v2", header])`, so the server reads the header but can't change it without the block failing to open. A reader refuses a frame with another number of parts, a part cut off or an IV of another length.

```json
{
  "v": 2,
  "account": "…",
  "device": "…",
  "series": "…",
  "day": 20787,
  "first": 1,
  "last": 2,
  "kind": "sync",
  "replaces": [],
  "sealed": 1796026800
}
```

| Field | Meaning |
| --- | --- |
| `account` | The account's 16 bytes |
| `device` | 16 bytes the phone draws when it registers or takes over, or the server draws for an import in the browser. The server takes blocks only from the recording phone with this ID, or from the session that started the import, with the import's token |
| `series` | 16 bytes, one series of blocks from one phone, or from one pass of an import over one file; summaries take a series of their own |
| `first`/`last` | The upload numbers of the first and last point, 1 to 2^31 - 1, `first` not after `last` |
| `kind` | `sync` for a block sent while recording, `day` for the final block of a day, `summary` below |
| `replaces` | Hashes of the blocks this one replaces |
| `sealed` | Unix seconds when the phone sealed the block, from 2000-01-01 to one day after the server's clock |

### Points

The plaintext is the encoded points compressed with raw deflate, with the compressed length as a 4-byte big-endian number in front. The whole plaintext, length included, is padded with zeros to a power of two from 128 bytes to 1 MiB, which keeps the block under the server's limit of 2 MiB. The encoded points take at most 8 MiB before compression, so a small block can't fill a reader's memory. Compressed bytes differ between deflate implementations, so a reader must accept any valid deflate stream. It refuses a plaintext of another size, padding that isn't zero, a stream that is cut off or ends before the length in front and more than 8 MiB of points.

The encoded points are unsigned LEB128 varints of at most 32 bits: at most five bytes, the fifth below 16. Text is UTF-8, read as it stands, a leading byte order mark included. A reader refuses numbers and text of any other form, counts and lengths past the end, a `time`, `zone` or `note` outside its range, a trip edit that breaks rule 5 and bytes after the last one, so the app and the browser read the same points from the same bytes.

1. The number of points.
2. The zone list: a count, then each zone as its UTF-8 length and its IANA name, in the order the points first use them.
3. The note list, in the same form and order.
4. The twelve columns of the table below, one after the other: every point's `time`, then every point's `lat` and so on. Each value is a 32-bit integer, stored as the zigzag-encoded difference to the value before it in the same column. The first value is compared with 0. Differences wrap around in 32 bits.
5. The trip edits, which a block without any may leave out: a count, then for each edit, sorted by point, the index of the point after the boundary as the difference to the index of the edit before it (the first one to 0), the seconds back to the point before the boundary, 1 to 2^31 - 1, and the action, 0 for merge and 1 for split.

| Column          | Unit                                                       |
| --------------- | ---------------------------------------------------------- |
| `time`          | Seconds since the start of the block's UTC day, 0 to 86399 |
| `lat`, `lon`    | Degrees × 10^7                                             |
| `accuracy`      | Metres                                                     |
| `altitude`      | Metres                                                     |
| `speed`         | Centimetres per second                                     |
| `bearing`       | Tenths of a degree                                         |
| `battery`       | Percent                                                    |
| `batteryStatus` | 1 discharging, 2 charging, 3 full                          |
| `zone`          | Index into the zone list                                   |
| `note`          | 0 for none, else the index into the note list plus 1       |
| `upload`        | The point's upload number                                  |

Values are rounded to the nearest integer, halves towards positive infinity, as Kotlin's `roundToInt` and JavaScript's `Math.round` do. An unknown value is -2^31.

A point belongs to the local date of its time in its own zone. Apps and the browser show days by that rule, so a reader showing one local day reads the UTC days around it.

A trip edit is the app's manual change at the boundary between two points: a merge keeps a gap of the trip rule from starting a new trip, a split starts one where the rule wouldn't. A block lists the edits at the boundary before each of its points; the point before may lie in the day before. A reader applies an edit only where the point before the boundary is the one the edit names, so an edit next to a deleted or hidden point changes nothing. The account's [Trip Edits](#trip-edits) list goes over these: where it names a boundary, its edit counts and the block's doesn't.

### Summary

A `summary` block holds the points of its UTC day thinned, so a year opens a few hundred points a day instead of thousands. It covers the points its phone sealed into the day's other blocks. It sits in a series of its own per phone, or per pass of an import over one file, and its `first` and `last` are 1 and 2^31 - 1, so it overlaps the day's earlier summary and replaces it through `replaces`. Its points are encoded as above, with two more columns after `upload` in the same form:

| Column  | Unit                                                                                          |
| ------- | --------------------------------------------------------------------------------------------- |
| `count` | How many points it stands for: itself and the dropped ones before it                          |
| `path`  | Centimetres from the kept point before it along the dropped ones, 0 for the day's first point |

The phone keeps the points `thinPoints` in `web/src/history/thin.ts` keeps, which `fixtures/thin` pins. It cuts the day into pieces at every gap of 15 minutes or more, at every change of local date and before every point a split edit starts a trip at. Each piece keeps its first and last point, its northernmost, southernmost, easternmost and westernmost point, the points Douglas-Peucker needs for 25 m and enough points that no two kept ones lie 15 minutes apart. The trip rule then cuts the same trips from the kept points, with the same start, end and extent, and through `path` the same distance; the counts add up to the day's points. A summary lists the trip edits of the points it keeps, after the `path` column, with the indices of the kept points. A stay's place can move by a few metres. For each `device` of a day, a reader takes its summaries where it has one and its other blocks where it doesn't.

## Live Link

A live link shows a phone's new points to anyone who holds it, without an account (API.md, Sharing a Live Link). The server draws the link's 16-byte ID and the phone draws a random 32-byte key, the link's AES-256-GCM key as it stands. The link is `https://<server>/#live=<id>.<key>`, both as base64url without padding. The key sits in the fragment, so neither the server nor a proxy log ever sees it.

A live block is `frame([header, iv, ciphertext])` like a block, encrypted under the link's key with the additional data `frame(["colota/live/v1", header])`. Its header is exact JSON:

```json
{ "v": 1, "link": "…", "day": 20787, "sealed": 1796025700 }
```

| Field | Meaning |
| --- | --- |
| `link` | The link's 16 bytes. The server takes only blocks that name the link they are sent to. Each link has a key of its own, so a block moved to another link doesn't open there |
| `day` | The UTC day of its points, from the day before the link was created to tomorrow |
| `sealed` | Unix seconds when the phone sealed the block, within one day of the server's clock |

Its points are encoded and padded as in [Points](#points), without trip edits. The note list is empty and every `note` is 0, and every `upload` is -2^31, so a link shares where the phone is but not its notes or the history's numbering. The phone also leaves every `accuracy`, `altitude`, `speed`, `bearing`, `battery` and `batteryStatus` unknown and names `UTC` as every point's zone, since the viewer's page shows only where the phone is and when. The phone sends only points recorded after the link was created. The server numbers the blocks in the order they arrive, and a reader takes them in that order and sorts the points by time.

## Device Status

A phone tells the browser whether it tracks and what keeps it from tracking (API.md, Device Status). The status is 540 bytes: a random 12-byte IV, 512 bytes encrypted with AES-256-GCM under `block` and the 16-byte tag. The additional data is `frame(["colota/device-status/v1", id])` with the server device ID as UTF-8, so a status moved to another device doesn't open. Another account's status doesn't open either, since its `block` key differs.

The plaintext is UTF-8 JSON of at most 512 bytes, padded with spaces to 512, so its size tells nothing. A phone shortens `model` until it fits.

```json
{
  "sealed": 1796026800,
  "model": "Pixel 7",
  "android": "16",
  "app": "1.23.0",
  "tracking": true,
  "locationOn": true,
  "locationAlways": true,
  "locationPrecise": true,
  "batteryOptimized": false,
  "unsent": 312,
  "unsentSince": 1796020000
}
```

| Field              | Meaning                                                                                         |
| ------------------ | ----------------------------------------------------------------------------------------------- |
| `sealed`           | Unix seconds when the phone sealed it                                                           |
| `model`            | The phone's model as Android names it                                                           |
| `android`          | The Android version as Android names it                                                         |
| `app`              | Colota's version                                                                                |
| `tracking`         | Whether tracking is on                                                                          |
| `locationOn`       | Whether location is turned on in Android                                                        |
| `locationAlways`   | Whether Colota may use the location all the time, not only while it is open                     |
| `locationPrecise`  | Whether Colota may use the precise location, not only the approximate one                       |
| `batteryOptimized` | Whether Android still optimizes Colota's battery use, which can stop tracking in the background |
| `unsent`           | How many recorded points the server doesn't have yet                                            |
| `unsentSince`      | Unix seconds of the oldest of them, null when `unsent` is 0                                     |

A reader skips fields it doesn't know, so a newer phone can add fields under the same label. It takes as unknown a missing field, one of another JSON type, a count that isn't a whole number from 0 and a time outside 2000-01-01 to one day after its own clock. The server keeps only the status that arrived last and could hand out an older one, which `sealed` dates.

## Places

The account's named places are one list, which the browser and every phone of the user read and the browser and the recording phone replace whole (API.md, Places). A stay takes the name of the nearest place whose centre lies within that place's radius, by `placeAt` in `packages/shared/src/stays.ts`, which `fixtures/stays` pins with the stay rule.

The list is sealed like the device status: a random 12-byte IV, the plaintext encrypted with AES-256-GCM under `block` and the 16-byte tag. The additional data is `frame(["colota/places/v1"])`. Another account's list doesn't open, since its `block` key differs. The plaintext is UTF-8 JSON padded with spaces to a power of two from 1 KiB to 256 KiB, so its size tells roughly how many places there are, but not which.

```json
{
  "places": [
    {
      "id": "…",
      "name": "Home",
      "lat": 525200000,
      "lon": 134050000,
      "radius": 75,
      "added": 1796029000
    }
  ],
  "apart": [["…", "…"]]
}
```

| Field        | Meaning                                                                                        |
| ------------ | ---------------------------------------------------------------------------------------------- |
| `id`         | 16 random bytes as base64url without padding, drawn when the place is named. A rename keeps it |
| `name`       | 1 to 100 Unicode code points, without control characters                                       |
| `lat`, `lon` | The centre in degrees × 10^7, as in [Points](#points)                                          |
| `radius`     | Metres, 10 to 1000                                                                             |
| `added`      | Unix seconds when it was named, from 2000-01-01                                                |

`apart` lists pairs of place `id`s the user kept apart, so a reader doesn't offer to merge them again. A pair is an array of two `id`s in either order. A reader skips a pair that isn't one, and a writer keeps a pair whose place was deleted. A list without `apart`, or with one that isn't an array, keeps no places apart, and a writer that keeps two places apart replaces such a value.

A reader skips an entry of `places` that isn't an object, breaks a rule of this table or repeats the `id` of a place it took, and every field it doesn't know. A writer keeps all of that where it was, of the list and of each place, so an older reader doesn't drop what a newer app added, and a rename changes the entry a reader takes for that `id`. Every number in the list, in fields a reader doesn't know too, is one a 64-bit float holds exactly, since the browser reads and writes them as such. The server keeps only the list stored last and could hand out an older one.

## Trip Edits

The account's trip edits are one list, which the browser and every phone of the user read and the browser and the recording phone replace whole (API.md, Trip Edits). It holds the edits made where a phone can't seal them into its blocks, such as in the browser, and a phone takes them into its own.

The list is sealed as the places are, with the additional data `frame(["colota/trip-edits/v1"])` and the same sizes.

```json
{
  "edits": [{ "before": 1796029000, "after": 1796029060, "action": 1, "at": 1796029500 }]
}
```

| Field             | Meaning                                                                                |
| ----------------- | -------------------------------------------------------------------------------------- |
| `before`, `after` | Unix seconds of the points either side of the boundary, from 2000-01-01, `after` later |
| `action`          | 0 for merge, 1 for split, 2 for none: the trip rule decides, as before the first edit  |
| `at`              | Unix seconds when the edit was made, from 2000-01-01                                   |

A reader takes for each boundary the entry with the latest `at`, and of two with the same `at` the later in the list. It applies the entry as a block's trip edit is applied, only where the two points are next to each other, and in place of any edit a block lists for that boundary; `2` removes that one too. A reader skips an entry that isn't an object or breaks a rule of this table and every field it doesn't know. A writer replaces the readable entries of each boundary it edits with one and keeps everything else as it was, so the list holds one entry per edited boundary. Undoing an edit writes the boundary's action from before it, `2` where there was none. As for the places, every number is one a 64-bit float holds exactly, and the server keeps only the list stored last.

## Photos

What the account needs to show photos from the user's Immich is one list, which only the browser reads and replaces, at `GET` and `PUT /api/photos`. The browser sends the API key in it to Colota Server with each photo request, which passes it on to Immich and doesn't store it, so the database holds the key only sealed. Whoever has the seed, through the recovery words or the password and the wrapped seed, reads it.

The list is sealed as the places are, with the additional data `frame(["colota/photos/v1"])` and the same sizes.

```json
{
  "key": "…",
  "photos": []
}
```

| Field    | Meaning                                                                                                |
| -------- | ------------------------------------------------------------------------------------------------------ |
| `key`    | The API key of the user's Immich account, 1 to 200 printable ASCII characters without spaces, optional |
| `photos` | Always empty. What the user chose about photos is in Photo Choices, since this list goes with the key  |

Without a `key`, or with one that breaks its rule, the user isn't connected. A list without `photos` isn't one. A writer keeps every entry and field it doesn't know, and disconnecting removes only `key`. The server keeps only the list stored last, and it could hand out an older one. It deletes every user's list when an admin changes or removes the address it reaches Immich at, so no key is sent to an Immich other than the one it was made for. Backups leave the lists out and a restore deletes them, so no key moves to another server either.

## Photo Choices

Which photos the user hid in Colota, which named places show none, which photos the user added to a place and whether uploaded photos get a location is a list of its own, which only the browser reads and replaces, at `GET` and `PUT /api/photo-choices`. It holds no key, so it survives disconnecting and a change of the Immich address, and backups contain it.

The list is sealed as the places are, with the additional data `frame(["colota/photo-choices/v1"])` and the same sizes.

```json
{
  "addLocation": false,
  "choices": [
    { "hidden": "8a3f5c1e-2b47-4d90-a6c8-1f7e9b0d2c34" },
    { "photosOff": "…" },
    { "added": "…", "place": "…", "month": "2026-12" }
  ]
}
```

`addLocation` is `false` when Colota adds no location to an uploaded photo that has none. Without the field, or with any other value, it adds one.

Each entry in `choices` is one choice. `hidden` and `photosOff` stand alone, `added` comes with `place` and `month`:

| Field | Meaning |
| --- | --- |
| `hidden` | Immich's ID of a hidden photo, a UUID in lowercase |
| `photosOff` | The `id` of a place in the places list whose stays and page show no photos |
| `added` | Immich's ID of a photo the user added to a place, a UUID in lowercase |
| `place` | The `id` of that place |
| `month` | The month on the camera's clock the photo was taken in, as `YYYY-MM`, so a reader knows which one to ask Immich for |

The order is the order the choices were made in, the latest last. A list without `choices` isn't one. A reader skips an entry it can't read, and an ID that no photo or place has is no error, since a deleted photo or place keeps its entry. A writer keeps every entry and field it doesn't know. A photo can be added to several places, with an entry for each. An entry keeps its `month` when the date of the photo changes in Immich later. Showing a photo again, showing photos at a place or removing an added photo takes the entry out. The server keeps only the list stored last.

## Trash

A trash entry says which points every reader hides until the user restores them or the recording phone removes them for good (API.md, Trash). Each entry is an object of its own, which the browser or the recording phone seals. The server sees when it was moved and roughly how large it is, but not which points it hides.

An entry is sealed like the device status, with the additional data `frame(["colota/trash/v1", id])`, where `id` is the entry's ID: a random UUID in lowercase that the writer draws, so an entry doesn't open under another one's ID. The plaintext is UTF-8 JSON padded with spaces to a power of two from 1 KiB to 16 KiB. It hides either whole dates or times:

```json
{ "kind": "days", "from": "2026-11-30", "to": "2026-12-01", "points": 2840 }
```

```json
{ "kind": "trip", "zone": "Europe/Berlin", "ranges": [[1796029000, 1796030800]], "points": 31 }
```

| Field | Meaning |
| --- | --- |
| `kind` | `days`, or for times what the user picked: `trip`, `point` or `span` |
| `from`, `to` | Of `days`: the first and last local date as `YYYY-MM-DD`, `to` not before `from` |
| `ranges` | Of times: 1 to 500 pairs of Unix seconds, each the first and last second hidden, the second not before the first and at most 8640000000000, the last a browser can show |
| `zone` | Of times: the zone the phone was in, as in a block's `zones`, for showing them |
| `points` | How many recorded points the entry hid when it was moved, 0 or more, for showing it |

A reader hides a point when its time is at most the entry's `trashedAt`, which the server sets, and, for `days`, its local date in the point's own zone lies from `from` to `to`, or for times its time lies in one of the ranges. Points recorded later stay, so a trashed today fills again. `ranges` can overlap and come in any order.

A reader ignores a field it doesn't know. It takes an entry with `ranges` and a `kind` it doesn't know as a `span`. An entry that doesn't open or breaks a rule of this table hides nothing, and no phone removes anything for it.

In a summary, `path` leads over the points since the summary point before it. Where a reader hides that one, it measures the distance to the next point straight instead.
