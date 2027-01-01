# Colota Server API for Phones

The routes a phone uses, under `/v1`. The app sends only over HTTPS, or over plain HTTP to `localhost` and `127.0.0.1` on the phone itself. Bodies are JSON. A DELETE has no body and may still say `Content-Type: application/x-www-form-urlencoded`, which Android adds. Blocks, keys and other bytes travel as base64 text and are described in `FORMATS.md`.

Two IDs name a phone. The **server device ID** is a UUID from `/v1/pair` and `GET /v1/device`. The **phone ID** is 16 random bytes the phone draws when it registers or takes over; its blocks carry it as `device`.

## Answers

| Status | Meaning                                                                                     |
| ------ | ------------------------------------------------------------------------------------------- |
| 400    | The body or the query is not valid. The same request again gets the same answer             |
| 401    | The token is unknown: the user or the phone removed the device, or another phone took over  |
| 403    | The device may not do this, see each route                                                  |
| 408    | The request took over 20 minutes to arrive and nothing of it was kept. No problem detail    |
| 413    | The body is over the route's limit: 4 MiB on `/v1/batches` and live blocks, 1 MiB elsewhere |
| 415    | A body without `Content-Type: application/json`                                             |
| 429    | Too many requests. `Retry-After` gives the seconds to wait                                  |
| 5xx    | The server failed. Each write is one transaction, so nothing of it was kept                 |

Errors are `application/problem+json` with `title`, `status` and, below 500, a `detail` text for people; from 500 on, an `errorId` that starts the server's log line. Clients act on the status, never on the text. The device routes refuse body fields they do not know with 400; `/v1/pair` drops them.

Every write can be sent again with the same bytes after a timeout or a 5xx: registering and switching answer 200, a batch answers `already_stored`. A phone keeps the bytes it sent until it has an answer and never seals a block again in between, because a new block has a new hash and meets the first one as `overlap`. A retried delete is the exception, see [Deleting](#deleting).

## Versions

`GET /v1/device` answers `server`, this server's version such as `0.1.0`, and `minApp`, the lowest `versionCode` of the app it works with. An app below `minApp` asks its user to update it and otherwise goes on as before: the server doesn't know the app's version and refuses only what it can't take. An app that needs a newer server compares `server`.

## Pairing

A logged-in user creates a pairing code in the browser, valid for 10 minutes. The phone trades it once:

```
POST /v1/pair {"code": "…", "name": "Pixel 7"}
```

| Status | Meaning                                                                                                    |
| ------ | ---------------------------------------------------------------------------------------------------------- |
| 201    | `{"id": "…", "token": "…"}`, the server device ID and its token                                            |
| 400    | `code` over 64 characters, or `name` not 1 to 100 characters or with a control character, U+2028 or U+2029 |
| 404    | The code is wrong, used or expired                                                                         |
| 429    | 30 tries per network in 15 minutes, shared with the browser's logins, setup and invites                    |

The token is the device's only credential. Send it as `Authorization: Bearer <token>` on every other route. It stays valid after a logout and stops working when the user removes the device, the phone unpairs or another phone takes over.

## Device Routes

Every route below answers 401 for an unknown token. Each request counts before its body is read, refused ones included: 180 uploads and 300 reads per device in a 15-minute window, apart from each other.

| Route | Counts as | Success |
| --- | --- | --- |
| `GET /v1/device` | read | 200 `{"id": "…", "email": "…", "account": "…", "server": "…", "minApp": …}`, `account` null without keys |
| `POST /v1/account` | upload | 201, or 200 for the same registration again |
| `POST /v1/batches` | upload | 200 with a result per block |
| `POST /v1/deletions` | upload | 200 `{"deletedAt": …}` |
| `GET /v1/account` | read | 200, the account |
| `GET /v1/days?from=&to=&blocks=true` | read | 200, one page of days |
| `POST /v1/account/switch` | upload | 201, or 200 for the same switch again |
| `PUT /v1/account/wrapped-key` | upload | 204 |
| `POST /v1/account/wrapped-key` | read | 200 `{"wrappedKey": "…"}` |
| `GET /v1/trash` | read | 200 `{"trash": […]}` |
| `POST /v1/trash` | upload | 204 |
| `DELETE /v1/trash/:id` | upload | 204 |
| `GET /v1/unlock-requests/:id` | read | 200 `{"browser": "…"}` |
| `POST /v1/unlock-requests/:id` | upload | 204 |
| `POST /v1/live-links` | upload | 201 `{"id": "…", "endsAt": "…"}` |
| `POST /v1/live-links/:id/blocks` | upload | 200 with a result per block |
| `DELETE /v1/live-links/:id` | upload | 204 |
| `PUT /v1/device/status` | upload | 204 |
| `GET /v1/places` | read | 200 `{"version": …, "places": "…"}` |
| `PUT /v1/places` | upload | 200 `{"version": …}` |
| `GET /v1/trip-edits` | read | 200 `{"version": …, "edits": "…"}` |
| `PUT /v1/trip-edits` | upload | 200 `{"version": …}` |
| `GET /v1/map/layers` | read | 200 `{"layers": […]}` |
| `DELETE /v1/device` | upload | 204 |

A phone is the recording phone after a 201 or 200 from `POST /v1/account` or the switch, until it gets a 401. Uploads, `POST /v1/deletions`, `PUT /v1/account/wrapped-key`, `POST /v1/trash` and `DELETE /v1/trash/:id` from any other device answer 403, also before the account has keys.

### Registering

`POST /v1/account {"account": "…", "device": "…", "keyCheck": "…"}` with the account ID and the phone ID (16 random bytes each) and the seed's `keyCheck` (32 bytes). The 200 needs the same body from the same device.

| Status | Meaning                                                                                                  |
| ------ | -------------------------------------------------------------------------------------------------------- |
| 400    | A value has the wrong length                                                                             |
| 409    | The account already has keys, even for the same phone paired again, or its account or phone ID is in use |

After the first phone only a switch brings in a phone.

### Uploading

`POST /v1/batches {"blocks": […]}`, at most 100 blocks. Base64 makes the JSON about 4/3 of the raw bytes, so 4 MiB of body carry about 3 MiB. The whole batch is one transaction. A block that isn't canonical base64 (`FORMATS.md`) makes the whole request a 400.

```json
{ "blocks": [{ "hash": "…", "result": "stored" }] }
```

The list keeps the order sent. `hash` is the base64 SHA-256 of the block's bytes.

| Result | Meaning |
| --- | --- |
| `stored` | Stored now |
| `already_stored` | Stored before, maybe since replaced or deleted. Don't send it again |
| `deleted` | Its day was deleted after the block was sealed, and it was never stored |
| `overlap` | Stored blocks of the same phone ID, series and day overlap its range and are not exactly the ones it replaces. Read the day again |
| `over_quota` | Past 8 MiB for the day or the user's storage limit |
| `too_big` | Over 2 MiB |
| `out_of_range` | A day, seal time or upload number outside its range |
| `invalid` | Wrong form, account or phone ID |

Hashes of replaced and deleted blocks are kept at least 30 days. The same bytes sent again get the same answer until the stored data changes.

### Deleting

`POST /v1/deletions {"from": 20787, "to": 20787}` deletes whole UTC days: their blocks. The range is cut to the days a block can have, so `from` 0 and `to` 2147483647 is the whole history.

| Status | Meaning                               |
| ------ | ------------------------------------- |
| 400    | `from` is after `to`                  |
| 403    | The device is not the recording phone |

The phone:

1. Holds uploads of those days before it sends the request, because a retried delete also removes what arrived in between.
2. Sends the request and waits for the answer.
3. Seals later blocks of those days at `deletedAt` or later. A block sealed earlier and never stored is `deleted`.

The token alone deletes, so a stolen token of the recording phone can delete the server's copy. The phone keeps its own.

Single points are deleted by replacing the day's block. A day from before a switch holds blocks of another phone ID, which can't be replaced, so it is deleted and uploaded again.

### Trash

The user moves days, trips, time spans and single points to the trash in the browser, or trips and points on the recording phone. Their points stay in their blocks: every reader hides the points an entry names, as `FORMATS.md` describes (Trash), if they were recorded until its `trashedAt`. The browser restores an entry by deleting it until it is due, 30 days after it was trashed or at once when the user empties the trash.

`GET /v1/trash` answers `{"trash": [{"id", "sealed", "trashedAt", "due"}]}`, oldest entry first, to every device of the account. `sealed` is the entry in base64, `trashedAt` is Unix seconds. The answer comes with an `ETag`, in quotes. A device that sends it back as `If-None-Match` gets 304 without a body until an entry comes, goes or falls due, so it keeps the last list to go on removing due entries from.

`POST /v1/trash {"id", "sealed"}` stores what the user deleted on the recording phone and answers 204. The phone draws the ID, a random UUID in lowercase, and seals the entry for it, always with `ranges`: the server sets `trashedAt` when it stores the entry, so a date would also hide what was recorded there since the delete.

A phone without an answer reads the list first. An entry in it is stored, any other is sent again. A second try with the same ID changes nothing while the entry is stored, but one the user restored meanwhile goes to the trash again. Only a list read after the 204, or after a list that held the entry, says that a missing entry was restored.

| Status | Meaning |
| --- | --- |
| 400 | The ID is not a lowercase UUID, or `sealed` is not of a size `FORMATS.md` allows |
| 403 | The device is not the recording phone |
| 409 | The trash holds 1000 entries or 8 MiB, or the ID is another user's. The phone keeps the points hidden and tries again |

The recording phone removes each due entry for good:

1. It reads back every UTC day the entry can hide points of and drops its own points of the entry.
2. It deletes every UTC day that held a point of the entry (see Deleting) and uploads the day again without them: its own points as usual, the points it read and doesn't hold itself in a block of a series of their own, all sealed at `deletedAt` or later.
3. It sends `DELETE /v1/trash/:id` once every delete is answered. The entry goes, so the points would show again if a block still held them.

For a due entry that doesn't open it sends only step 3. No point is deleted, so points the entry hid show again.

`DELETE /v1/trash/:id` answers:

| Status | Meaning                                           |
| ------ | ------------------------------------------------- |
| 403    | The device is not the recording phone             |
| 404    | No such entry, or it went already                 |
| 409    | The entry is not due, so it can still be restored |

### Wrapping the Seed

`PUT /v1/account/wrapped-key {"password": "…", "wrappedKey": "…"}` stores the seed wrapped with the user's password as `FORMATS.md` describes, so a browser or a new phone can read with the password alone. The phone derives both keys from the password the user types and the `email` from `GET /v1/device`; `password` is the login key. A new wrapped seed replaces the old one.

| Status | Meaning                                                                                |
| ------ | -------------------------------------------------------------------------------------- |
| 400    | `wrappedKey` is not 60 bytes                                                           |
| 403    | The password is wrong, so nothing was stored, or the device is not the recording phone |
| 409    | The password changed while it was checked. Ask the user for the new one                |
| 429    | Wrong passwords count like wrong logins of the account, on top of the upload limit     |

`POST /v1/account/wrapped-key {"password": "…"}` gives it to any device of the user, for a switch with the password. It answers 403 for a wrong password, 404 without a wrapped seed and 429 like the store, because whoever holds it can guess the password offline.

A password reset deletes the wrapped seed and leaves every device paired, so the phone keeps uploading. The browser can't read again until the phone wraps the seed with the new password, and a wrap with the old password gets 403. When `GET /v1/account` answers `"wrappedKey": false`, the recording phone asks the user for the password and stores the wrapped seed again.

A change of the email or password in the browser stores the seed wrapped for the new ones, so the phone needs nothing; without a wrapped seed before, there is none after. The email can change, so the phone reads it from `GET /v1/device` each time it wraps.

### Unlocking a Browser

A browser shows a QR code or opens Colota on its own phone, for 2 minutes (`FORMATS.md`, Phone Unlock), and any device of the same user may answer it once.

`GET /v1/unlock-requests/:id` answers `{"browser"}`: the session's name, such as `Firefox on Linux`, or null. The phone names the browser and asks for the screen lock before it answers.

`POST /v1/unlock-requests/:id {"sealed": "…"}` stores the answer, which the browser takes once.

| Status | Meaning                                                                                     |
| ------ | ------------------------------------------------------------------------------------------- |
| 400    | `sealed` is not 60 bytes                                                                    |
| 404    | The code expired, was answered or replaced, its session ended or it belongs to another user |

### Sharing a Live Link

A live link shows the phone's new points to anyone who holds it, without an account, until it ends (`FORMATS.md`, Live Link). Any device of the user may create one, and at most 3 of the user's links run at once.

`POST /v1/live-links {"hours": 1}` creates a link for 1, 8 or 24 hours. It answers the link ID as base64url without padding and both times as ISO 8601. The phone draws the key and builds the link; the server never sees the key. It stops sending after the hours it asked for by its own clock, whatever `endsAt` says.

`POST /v1/live-links/:id/blocks {"blocks": […]}`, at most 100, answers like an upload. The phone sends the points recorded since its last block about once a minute, never one from before the link was created.

| Result | Meaning |
| --- | --- |
| `stored` | Stored now |
| `already_stored` | Stored before. Don't send it again |
| `over_quota` | Past 8 MiB for the link |
| `too_big` | Over 2 MiB |
| `out_of_range` | A day before the one before the link was created or after tomorrow, or sealed more than a day from the server's clock |
| `invalid` | Wrong form, or a header that names another link |

`DELETE /v1/live-links/:id` ends the link at once and deletes its blocks. The user can also end any of their links in the browser, and a server restore ends them all, so the phone keeps its links and stops sending to one that answers 404. An ended link's blocks go within a minute.

| Status | Meaning                                                          |
| ------ | ---------------------------------------------------------------- |
| 404    | Blocks or an end for a link that isn't this phone's or has ended |
| 409    | Creating while 3 links of the user run                           |

### Reading

Every device of the user reads. An account without keys answers 404.

`GET /v1/account` answers `{"account", "keyCheck", "firstDay", "lastDay", "wrappedKey", "restoreId"}`. `firstDay` and `lastDay` are the first and last day with blocks, null without any. `wrappedKey` is false until the recording phone stores a wrapped seed and again after a password reset. `restoreId` is a random UUID that changes with every restore, also of the same backup twice. A restore puts the blocks back as they were at the backup, so a phone that reads a different `restoreId` from the one it kept, or has none kept, compares its days with `GET /v1/days` and keeps the new one only once that compare is done.

`GET /v1/days?from=&to=` answers `{"days": […], "next": …}`, 400 when `from` is after `to`. Each day holds `day` and its `inventory` (`hash`, `device`, `series`, `first`, `last`, and `block` with `blocks=true`). Days without data are left out. A page holds whole days; a page with blocks carries about 2 MiB of them, and a bigger day comes alone. `next` is the first day not sent, null at the end. Always ask again with `from=<next>` and the same `to`. Each page is read from one snapshot.

### Switching Phones

A newly paired phone takes over:

1. `GET /v1/device`. `account` null: there is no account yet, so it registers instead.
2. Gets the seed from the recovery words, or from the password through `POST /v1/account/wrapped-key`, and checks it against `keyCheck` from `GET /v1/account`.
3. `POST /v1/account/switch {"password": "…", "device": "…"}` with the login key and a new phone ID.
4. Reads every day from `firstDay` to `lastDay` with `GET /v1/days?blocks=true`. The old phone can't upload any more, so nothing changes under the read.

| Status | Meaning                                                                            |
| ------ | ---------------------------------------------------------------------------------- |
| 201    | Switched. The old phone's device and token are gone                                |
| 200    | The same switch from the same device again                                         |
| 400    | The phone ID is not 16 bytes                                                       |
| 403    | The password is wrong, or the device is already the recording phone                |
| 404    | The account has no keys                                                            |
| 409    | The phone ID is in use, or the password changed while it was checked               |
| 429    | Wrong passwords count like wrong logins of the account, on top of the upload limit |

### Device Status

`PUT /v1/device/status {"status": "…"}` stores what the phone says about itself, sealed as `FORMATS.md` describes (Device Status), and replaces the status that arrived before. Any device of the user may send its own, one request at a time, so an older status never lands last. The phone sends it when tracking starts, during a sync pass when a field but `sealed` changed or 6 hours passed, and once after tracking stops, since it then syncs no more. Every request counts as contact, and the server can email the owner of a phone without contact for 24 hours, so a phone that doesn't track sends nothing on a timer.

| Status | Meaning                   |
| ------ | ------------------------- |
| 400    | `status` is not 540 bytes |

### Places

The account's named places are one list, sealed as `FORMATS.md` describes (Places), which the browser and every device of the user read and the browser and the recording phone replace whole, since among the phones only the recording one holds the seed. `GET /v1/places` answers `{"version": n, "places": "…"}`, where `version` counts the writes; before the first it is 0 and `places` is null. `PUT /v1/places {"version": n, "places": "…"}` stores a list based on the one read at `n` and answers the new version. When another writer stored a list since, it answers 409 and keeps that one, so the writer reads it, makes its change again and sends it with the new version. A writer that can't open the stored list doesn't write over it.

A stored list comes with an `ETag` of its sealed bytes' SHA-256 in base64, in quotes. A device that sends it back as `If-None-Match` gets 304 without a body while the list is still those bytes. The tag names the bytes, not the version, since a server restore can bring a version number back with another list.

| Status | Meaning |
| --- | --- |
| 304 | The list is still the one `If-None-Match` names |
| 400 | `places` is not a sealed list of a size `FORMATS.md` allows, in canonical base64, or the body has another field |
| 403 | The device is not the recording phone |
| 404 | The account has no keys yet |
| 409 | Another writer stored a list after `version` |

### Trip Edits

The account's trip edits are one list, sealed as `FORMATS.md` describes (Trip Edits), which the browser and every device of the user read and the browser and the recording phone replace whole, just as the places. `GET /v1/trip-edits` answers `{"version": n, "edits": "…"}` and `PUT /v1/trip-edits {"version": n, "edits": "…"}` stores a list based on the one read at `n`, with the same answers and statuses as Places; 409 says another writer stored a list since.

### Map Layers

`GET /v1/map/layers` answers `{"layers": [{"id", "type", "name", "url", "attribution", "minZoom", "maxZoom"}]}` to every device: the maps admins added for everyone on the server, oldest first, without the server's basemap. An `id` stays the same when an admin changes the layer.

`type` is `raster` or `style`. A `raster` layer has tiles of 256 px, its `url` holds `{z}`, `{x}` and `{y}`, and `minZoom` and `maxZoom` are the first and last level the provider has tiles for. The `url` of a `style` layer is the address of a MapLibre style JSON, and its zooms mean nothing. `attribution` is plain text. It is empty only for a style, whose own credits show then.

A `url` can hold an API key, so the phone keeps it out of its log. It can also be plain HTTP to `localhost` or `127.x.x.x`, which on a phone is the phone itself.

A server without this route answers 401, as for an unknown token, so a 401 here doesn't mean that the phone was removed. `GET /v1/device` tells.

### Unpairing

`DELETE /v1/device` removes the phone's own device: its token stops working at once, and an upload already under way finishes first. Its blocks stay with the account. After the recording phone unpairs, the account records again only through a switch. A retry after a lost answer gets 401, which means the same. The token alone is enough, as for every self-removal, so a stolen token of the recording phone can end its recording; the owner then takes over with the password or the recovery words.
