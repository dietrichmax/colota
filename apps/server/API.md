# Colota Server API for Phones

The routes a phone uses, under `/v1`. Bodies are JSON. Signed objects travel as base64 text and are described in `FORMATS.md`.

Two IDs name a phone. The **server device ID** is a UUID from `/v1/pair` and `GET /v1/device`; read requests carry it. The **card device ID** is 16 random bytes on the phone's card; blocks, key copies, adoptions and delete requests carry it.

## Answers

| Status | Meaning                                                                                              |
| ------ | ---------------------------------------------------------------------------------------------------- |
| 400    | The body, the query or a signed object is not valid. The same request again gets the same answer     |
| 401    | The token is unknown: the user or the phone removed the device, or another phone switched            |
| 403    | The device may not do this, see each route                                                           |
| 413    | The body is over the route's limit: 4 MiB on `/v1/batches` and `/v1/account/switch`, 1 MiB elsewhere |
| 415    | A body without `Content-Type: application/json`                                                      |
| 429    | Too many requests. `Retry-After` gives the seconds to wait                                           |
| 5xx    | The server failed. Each write is one transaction, so nothing of it was kept                          |

Errors are `application/problem+json` with `title`, `status` and, below 500, a `detail` text for people; from 500 on, an `errorId` that starts the server's log line. Clients act on the status, never on the text. The device routes refuse body fields they do not know with 400; `/v1/pair` drops them.

Every write can be sent again with the same bytes after a timeout or a 5xx: registering and switching answer 200, a batch answers `already_stored`, a read grant answers 204. A phone keeps the bytes it sent until it has an answer and never seals a block again in between, because a new block has a new hash and meets the first one as `overlap`. A retried delete is the exception, see [Deleting](#deleting).

## Pairing

A logged-in user creates a pairing code in the browser, valid for 10 minutes. The phone trades it once:

```
POST /v1/pair {"code": "…", "name": "Pixel 7"}
```

| Status | Meaning                                                                                 |
| ------ | --------------------------------------------------------------------------------------- |
| 201    | `{"id": "…", "token": "…"}`, the server device ID and its token                         |
| 400    | `code` over 64 characters, or `name` not 1 to 100 characters without control characters |
| 404    | The code is wrong, used or expired                                                      |
| 429    | 30 tries per network in 15 minutes, shared with the browser's logins, setup and invites |

The token is the device's only credential. Send it as `Authorization: Bearer <token>` on every other route. It stays valid after a logout and stops working when the user removes the device, the phone unpairs or another phone switches.

## Device Routes

Every route below answers 401 for an unknown token. Each request counts before its body is read, refused ones included: 180 uploads and 300 reads per device in a 15-minute window, apart from each other.

| Route | Counts as | Success |
| --- | --- | --- |
| `GET /v1/device` | read | 200 `{"id": "…", "name": "…", "email": "…", "account": "…"}`, `account` null without keys |
| `POST /v1/account` | upload | 201, or 200 for the same card again |
| `POST /v1/batches` | upload | 200 with a result per item |
| `POST /v1/deletions` | upload | 200 `{"deletedAt": …}` |
| `POST /v1/account/read` | read | 204 |
| `GET /v1/account` | read | 200, the account and its cards |
| `GET /v1/days?from=&to=&blocks=true` | read | 200, one page of days |
| `POST /v1/account/switch` | upload | 201, or 200 for the same switch again |
| `PUT /v1/account/wrapped-key` | upload | 204 |
| `GET /v1/trash` | read | 200 `{"trash": […]}` |
| `DELETE /v1/trash/:id` | upload | 204 |
| `GET /v1/unlock-requests/:id` | read | 200 `{"publicKey": "…", "browser": "…"}` |
| `POST /v1/unlock-requests/:id` | upload | 204 |
| `DELETE /v1/device` | upload | 204 |

A phone is the recording phone after a 201 or 200 from `POST /v1/account` or the switch, until it gets a 401. Uploads, `POST /v1/deletions` and `DELETE /v1/trash/:id` from any other device answer 403, also before the account has keys.

### Registering

`POST /v1/account {"card": "…"}` with the first card (generation 1). The 200 needs the same card from the same device.

| Status | Meaning |
| --- | --- |
| 400 | The card is not valid or not generation 1 |
| 409 | The account already has keys, even for the same phone paired again, or its account or card device ID is in use |

After the first card only a phone switch brings in a phone.

### Uploading

`POST /v1/batches {"keyCopies": […], "blocks": […]}`, at most 200 key copies and 100 blocks. Base64 makes the JSON about 4/3 of the raw bytes, so 4 MiB of body carry about 3 MiB. The whole batch is one transaction. Key copies are stored first, so a block may come in the same batch as the copies of its key.

```json
{ "keyCopies": [{ "hash": "…", "result": "stored" }], "blocks": [{ "hash": "…", "result": "stored" }] }
```

Each list keeps the order sent. `hash` is the base64 SHA-256 of the item's bytes.

| Result | For | Meaning |
| --- | --- | --- |
| `stored` | both | Stored now |
| `already_stored` | both | Stored before, maybe since replaced or deleted. Don't send it again |
| `deleted` | blocks | Its day was deleted after the block was sealed, and it was never stored |
| `overlap` | blocks | Stored blocks of the same card device ID, generation, series and day overlap its range and are not exactly the ones it replaces. Read the day again |
| `missing_key_copy` | blocks | The copies of its key for `kem` and `recovery` are not both stored for its generation and UTC month |
| `over_quota` | both | Past 8 MiB for the day or the user's storage limit |
| `too_big` | blocks | Over 2 MiB |
| `out_of_range` | blocks | A day, seal time or upload number outside its range |
| `invalid` | both | Wrong signature, form, account, card device ID or generation; for a copy also a day out of range or another reader |
| `conflict` | key copies | A different copy exists for this key and reader, or the key ID belongs to another day. Draw a new day key |

Hashes of replaced and deleted blocks are kept at least 30 days. The same bytes sent again get the same answer until the stored data changes: `missing_key_copy` clears once both copies are stored.

### Deleting

`POST /v1/deletions {"request": "…"}` with a delete request from `FORMATS.md`. It deletes whole UTC days: blocks and adoptions. A day key serves its whole month, so its copies go only once no block uses it, and only if they name a deleted day or the key had blocks in the range. The range is cut to the days a block can have, so `from` 0 and `to` 2147483647 is the whole history.

| Status | Meaning                                                               |
| ------ | --------------------------------------------------------------------- |
| 400    | The request is not valid, has expired or runs more than an hour ahead |
| 403    | The device is not the recording phone                                 |

The phone:

1. Holds uploads of those days before it sends the request, because a retried delete also removes what arrived in between.
2. Sends the request and waits for the answer.
3. Seals later blocks of those days at `deletedAt` or later. A block sealed earlier and never stored is `deleted`.
4. Sends a key's copies again when a block with that key comes back `missing_key_copy` and none of its copies is still waiting, since a key that lost all its blocks loses its copies.

Single points are deleted by replacing the day's block. A day from before a phone switch can't be replaced, so it is deleted and uploaded again.

### Trash

The user moves local dates to the trash in the browser. Their points stay in their blocks: every reader hides the points whose local date, in the point's own zone, lies from `from` to `to` of an entry and whose time is at most its `trashedAt`. Points recorded later on those dates, as on a trashed today, stay. The browser restores an entry by deleting it until it is due, 30 days after it was trashed or at once when the user empties the trash.

`GET /v1/trash` answers `{"trash": [{"id", "from", "to", "trashedAt", "due"}]}`, oldest dates first, to every device of the account. `from` and `to` are dates as `YYYY-MM-DD`, `trashedAt` is Unix seconds.

The recording phone removes each due entry for good:

1. It reads the UTC days around those dates back and drops its own points of the entry.
2. It deletes every UTC day that held a point of the entry (see Deleting) and uploads the day again without them: its own points as usual, the points it read and doesn't hold itself in a block of a series of their own, all sealed at `deletedAt` or later.
3. It sends `DELETE /v1/trash/:id` once every delete is answered. The entry goes, so the points would show again if a block still held them.

| Status | Meaning                                           |
| ------ | ------------------------------------------------- |
| 403    | The device is not the recording phone             |
| 404    | No such entry, or it went already                 |
| 409    | The entry is not due, so it can still be restored |

### Wrapping the Recovery Key

`PUT /v1/account/wrapped-key {"password": "…", "wrappedKey": "…"}` stores the recovery seed wrapped with the user's password as `FORMATS.md` describes, so the browser can read with the password alone. The phone derives both keys from the password the user types and the `email` from `GET /v1/device`; `password` is the login key. A new wrapped key replaces the old one.

| Status | Meaning                                                                                |
| ------ | -------------------------------------------------------------------------------------- |
| 400    | `wrappedKey` is not 60 bytes                                                           |
| 403    | The password is wrong, so nothing was stored, or the device is not the recording phone |
| 409    | The password changed while it was checked. Ask the user for the new one                |
| 429    | Wrong passwords count like wrong logins of the account, on top of the upload limit     |

The browser gets the wrapped key back only with the password, because whoever holds it can guess the password offline.

A password reset deletes the wrapped key and leaves every device paired, so the phone keeps uploading. The browser can't read again until the phone wraps the key with the new password, and a wrap with the old password gets 403. When `GET /v1/account` answers `"wrappedKey": false`, the recording phone asks the user for the password and stores the wrapped key again.

### Unlocking a Browser

A browser shows a QR code for 2 minutes (`FORMATS.md`, Phone Unlock), and any device of the same user may answer it once.

`GET /v1/unlock-requests/:id` answers `{"publicKey", "browser"}`: the browser's one-time public key and its session's name, such as `Firefox on Linux`, or null. The phone checks `publicKey` against the code, names the browser and asks for the screen lock before it answers.

`POST /v1/unlock-requests/:id {"sealed": "…"}` stores the answer, which the browser takes once.

| Status | Meaning                                                                                     |
| ------ | ------------------------------------------------------------------------------------------- |
| 400    | `sealed` is not 1176 bytes                                                                  |
| 404    | The code expired, was answered or replaced, its session ended or it belongs to another user |

### Reading

The recording phone reads with the copies for its card's `kem`. A phone that sent a read request signed by the root key reads with the recovery copies until the request's `until`, at most an hour; the grant wins over the recording phone's own copies, so a phone can get its day keys back after a crash. Any other device gets 403. An account without keys answers 404.

`POST /v1/account/read {"request": "…"}` answers 204, 400 for a request that is not valid, 403 for a device that may not ask and 404 without keys. A newly paired phone and the recording phone may ask.

`GET /v1/account` answers `{"account", "generation", "cards", "firstDay", "lastDay", "wrappedKey"}`. `cards` is the base64 cards, oldest generation first. `firstDay` and `lastDay` are the first and last day with blocks, null without any. `wrappedKey` is false until the recording phone stores a wrapped key and again after a password reset.

`GET /v1/days?from=&to=` answers `{"days": […], "next": …}`, 400 when `from` is after `to`. Each day holds `day`, its `inventory` (`hash`, `generation`, `series`, `first`, `last`, `key`, and `block` with `blocks=true`; summaries included, which a switch adopts like every other block), the reader's `keyCopies` and the day's `adoption` (null without one). A copy comes with the day it names, or with the first day of the page that uses its key when the named day lies before the page, so a reader opening a page can open every block in it. Days without data are left out. A page holds whole days; a page with blocks carries about 2 MiB of them, and a bigger day comes alone. `next` is the first day not sent, null at the end. Always ask again with `from=<next>` and the same `to`. Each page is read from one snapshot.

### Switching Phones

A newly paired phone with the recovery key takes over:

1. `GET /v1/device`. `account` null: there is no account yet, so it registers instead. Otherwise it goes on with that account.
2. `POST /v1/account/read` with a read request for its server device ID and the account ID.
3. `GET /v1/account`, then every day from `firstDay` to `lastDay` with `GET /v1/days?blocks=true`. It opens the recovery copies and checks the blocks.
4. `POST /v1/account/switch {"card": "…", "adoptions": […]}` with a card of the next generation and one adoption per day with blocks (see `FORMATS.md`). The card keeps the account, root and recovery keys; its card device ID, `kem` and `sign` are new to the account and the card device ID is new to the server.
5. Uploads copies of the old day keys for its own `kem`, and draws new day keys for anything it seals.

| Status | Meaning |
| --- | --- |
| 201 | Switched. The old phone's device, token and `kem` copies are gone |
| 200 | The same card from the same device again |
| 400 | The card or an adoption is not valid, the card has another account, root or recovery key, reuses earlier keys or a day is adopted twice |
| 403 | The device is not newly paired |
| 404 | The account has no keys |
| 409 | The history changed since the phone read it, another phone switched first, or the card device ID is in use |

After a 409 the phone sends a new read request if its grant may have run out, then `GET /v1/account`: a higher `generation` means another phone switched, the same one means the history changed and it reads again. An old phone that keeps uploading makes every switch 409, so the user removes it first.

### Unpairing

`DELETE /v1/device` removes the phone's own device: its token stops working at once, and an upload already under way finishes first. The card, blocks and key copies stay with the account. After the recording phone unpairs, the account records again only through a phone switch. A retry after a lost answer gets 401, which means the same. The token alone is enough, as for every self-removal, so a stolen token of the recording phone can end its recording; the owner then takes over with the recovery words.
