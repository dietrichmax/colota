# Colota Server Formats

Colota Server stores location history that it cannot read. The phone encrypts every point before upload and signs everything it sends, so the server only checks signatures, sizes and dates. This file describes those objects byte by byte. `fixtures/server/v1.json` holds a worked example of each.

## Basics

- **Base64** - the standard alphabet with padding. A key must be canonical: decoding and encoding it again gives the same text.
- **Frame** - parts joined with each part's length in front, as a 4-byte big-endian number.
- **Signed object** - `frame([body, signature])`, where `body` is `frame(parts)` and the Ed25519 signature covers `frame([label, body])`. The label names the object and its version, for example `colota/block/v1`.
- **Exact JSON** - the header of a signed object holds the listed fields in the listed order, without spaces, with numbers as plain integers. The server refuses any other form, so two JSON parsers can never read the same signed bytes differently.
- **Days** - UTC days since 1970-01-01. The server accepts days from 2000-01-01 to tomorrow.
- **Hash** - the SHA-256 of all bytes of a signed block.

## Keys

| Key        | Type    | Holder                                                     |
| ---------- | ------- | ---------------------------------------------------------- |
| `root`     | Ed25519 | The account. Signs cards and read requests                 |
| `recovery` | X-Wing  | The account. Reads every day key after a phone switch      |
| `kem`      | X-Wing  | One phone. Reads the day keys it wrote                     |
| `sign`     | Ed25519 | One phone. Signs blocks, key copies, adoptions and deletes |

X-Wing ([draft-connolly-cfrg-xwing-kem-11](https://datatracker.ietf.org/doc/draft-connolly-cfrg-xwing-kem/11/)) combines X25519 with ML-KEM-768, so a key copy stays closed unless both are broken. Its private key is a 32-byte seed, its public key 1216 bytes. Ed25519 keys are 32 bytes.

Signatures stay Ed25519 for now: unlike encrypted data, a signature can't be recorded today and broken later, so it only has to change before quantum computers can forge one. Every signed object moves to Ed25519 plus ML-DSA-65 before NIST deprecates Ed25519 in 2030, and `ColotaObjectsTest` fails from 2028 until it has.

Every UTC month gets a random 32-byte AES-256 key and a random 16-byte key ID, which seals every block of the month, the final block of a day included. A key belongs to one month and one card, so a phone that took over draws new keys, even for a month the old phone started.

## Recovery Words

`root` and `recovery` come from 32 random bytes, which the owner writes down as 24 words of the [BIP-39 English list](https://github.com/bitcoin/bips/blob/master/bip-0039/english.txt) (2048 lines, SHA-256 `2f5eed53a4727b4bf8880d8f3f199efc90e58503646d9ff8eff3a2ed3b24dbda`). To get the words, append the first byte of the bytes' SHA-256 and split the 264 bits into 24 numbers of 11 bits, most significant bit first. Each number is a word's position in the list, counting from 0. Reading them back refuses a word that is not in the list, a count other than 24 and a wrong checksum byte, and ignores upper case and any Unicode whitespace around and between words. BIP-39's own seed (PBKDF2 with a passphrase) is not used.

Each key is 32 bytes of HKDF-SHA256 with the 32 bytes as input key material and an empty salt:

| Key        | Info                 | Output                  |
| ---------- | -------------------- | ----------------------- |
| `root`     | `colota/root/v1`     | The Ed25519 seed        |
| `recovery` | `colota/recovery/v1` | The X-Wing private seed |

## Password

The password never leaves the device it is typed on. The browser turns it into 32 bytes with Argon2id (version 19, 65536 KiB, 3 passes, 4 lanes, no secret and no associated data):

- **Password** - its UTF-8 bytes after Unicode NFC normalization, so the same password typed on two keyboards gives the same key.
- **Salt** - the SHA-256 of the UTF-8 bytes of `colota/password/v1:` followed by the email address as typed, in lower case. The server takes ASCII addresses only, so this maps A-Z to a-z.

The login key is 32 bytes of HKDF-SHA256 with those 32 bytes as input key material, an empty salt and the info `colota/login/v1`. It goes as base64 wherever a route asks for the password, and the server hashes it like a password. The server refuses anything but base64 of 32 bytes there, so a typed password never gets stored. Because the email is the salt, changing an account's email needs the password again.

## Wrapped Recovery Key

The password opens the `recovery` seed, so a browser can read the history without the words. It never opens `root`, so setting up a new phone after losing the old one still takes the words.

The unlock key is 32 bytes of HKDF-SHA256 with the same 32 Argon2id bytes as the login key, an empty salt and the info `colota/unlock/v1`. It never leaves the device, and the login key doesn't lead to it.

The wrapped key is 60 bytes: a random 12-byte IV, the 32-byte `recovery` seed encrypted with AES-256-GCM under the unlock key and the 16-byte tag. The additional data is `frame(["colota/wrapped-key/v1", account])` with the account's 16 raw bytes, so a wrapped key doesn't open for another account. A reader drops the seed when the tag doesn't match, which means a wrong password or a wrapped key made with an older password or email, and when the seed's X-Wing public key isn't the card's `recovery`.

A wrapped key opens only with the password and email it was made with, so changing either needs a new one. Anyone who holds it, a database backup included, can guess passwords offline at one Argon2id run per guess. New Argon2id parameters come with new `login`, `unlock` and `wrapped-key` labels.

## Phone Unlock

A phone of the account opens the history in a browser without the password. The browser makes a one-time X-Wing key pair and shows a QR code with the link `colota://unlock?id=<id>&key=<hash>`, which the phone's camera opens in the app: `id` is the request ID the server gave, URL-encoded, `hash` the SHA-256 of the 1216-byte public key as base64url without padding. Before it seals, the phone checks the public key the server hands it against `hash`, so a server that swaps the key gets nothing it can open.

The answer is `frame([encapsulated key, encrypted seed])`, 1176 bytes: the 1120-byte encapsulated key and the 32-byte `recovery` seed encrypted, 48 bytes with the tag. The encryption is HPKE as for a key copy, with the info the bytes of `colota/phone-unlock/v1` followed by the request ID as text, so an answer moved to another request doesn't open. It is not signed: the browser drops a seed whose X-Wing public key isn't the card's `recovery`.

## Card

Label `colota/phone/v1`, signed by `root`, one part:

```json
{
  "v": 1,
  "account": "…",
  "device": "…",
  "generation": 1,
  "root": "…",
  "recovery": "…",
  "kem": "…",
  "sign": "…",
  "signer": "root"
}
```

`account` and `device` are 16 random bytes. `generation` starts at 1 and goes up by one with each phone switch. `root` and `sign` are 32 bytes, `recovery` and `kem` 1216 bytes, and all four must differ.

## Block

Label `colota/block/v1`, signed by the phone's `sign` key, three parts: the header, a 12-byte IV and the AES-256-GCM ciphertext with its 16-byte tag. The header bytes are the additional data.

```json
{
  "v": 1,
  "account": "…",
  "device": "…",
  "generation": 1,
  "series": "…",
  "day": 20787,
  "first": 1,
  "last": 2,
  "kind": "sync",
  "key": "…",
  "replaces": [],
  "sealed": 1796026800
}
```

| Field          | Meaning                                                                                           |
| -------------- | ------------------------------------------------------------------------------------------------- |
| `series`       | 16 bytes, one series of blocks from one phone                                                     |
| `first`/`last` | The upload numbers of the first and last point, 1 to 2^31 - 1, `first` not after `last`           |
| `kind`         | `sync` for a block sent while recording, `day` for the final block of a day, `summary` below      |
| `key`          | The ID of the day key                                                                             |
| `replaces`     | Hashes of the blocks this one replaces                                                            |
| `sealed`       | Unix seconds when the phone sealed the block, from 2000-01-01 to one day after the server's clock |

### Points

The plaintext is the encoded points compressed with raw deflate, with the compressed length as a 4-byte big-endian number in front. The whole plaintext, length included, is padded with zeros to a power of two from 128 bytes to 1 MiB, which keeps the block under the server's limit of 2 MiB. Compressed bytes differ between deflate implementations, so a reader must accept any valid deflate stream.

The encoded points are unsigned LEB128 varints:

1. The number of points.
2. The zone list: a count, then each zone as its UTF-8 length and its IANA name, in the order the points first use them.
3. The note list, in the same form and order.
4. The twelve columns of the table below, one after the other: every point's `time`, then every point's `lat` and so on. Each value is a 32-bit integer, stored as the zigzag-encoded difference to the value before it in the same column. The first value is compared with 0. Differences wrap around in 32 bits.
5. The trip edits, which a block without any may leave out: a count, then for each edit, sorted by point, the index of the point after the boundary as the difference to the index of the edit before it (the first one to 0), the seconds back to the point before the boundary, at least 1, and the action, 0 for merge and 1 for split.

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

A trip edit is the app's manual change at the boundary between two points: a merge keeps a gap of the trip rule from starting a new trip, a split starts one where the rule wouldn't. A block lists the edits at the boundary before each of its points; the point before may lie in the day before. A reader applies an edit only where the point before the boundary is the one the edit names, so an edit next to a deleted or hidden point changes nothing.

### Summary

A `summary` block holds the points of its UTC day thinned, so a year opens a few hundred points a day instead of thousands. It covers the points the phone sealed into the day's other blocks of its generation. It sits in a series of its own per card, and its `first` and `last` are 1 and 2^31 - 1, so it overlaps the day's earlier summary and replaces it through `replaces`. Its points are encoded as above, with two more columns after `upload` in the same form:

| Column  | Unit                                                                                          |
| ------- | --------------------------------------------------------------------------------------------- |
| `count` | How many points it stands for: itself and the dropped ones before it                          |
| `path`  | Centimetres from the kept point before it along the dropped ones, 0 for the day's first point |

The phone keeps the points `thinPoints` in `web/src/history/thin.ts` keeps, which `fixtures/thin` pins. It cuts the day into pieces at every gap of 15 minutes or more, at every change of local date and before every point a split edit starts a trip at. Each piece keeps its first and last point, its northernmost, southernmost, easternmost and westernmost point, the points Douglas-Peucker needs for 25 m and enough points that no two kept ones lie 15 minutes apart. The trip rule then cuts the same trips from the kept points, with the same start, end and extent, and through `path` the same distance; the counts add up to the day's points. A summary lists the trip edits whose two points it keeps, after the `path` column, with the indices of the kept points. A stay's place can move by a few metres. For each generation of a day, a reader takes its summaries where it has one and its other blocks where it doesn't.

## Key Copy

Label `colota/key-copy/v1`, signed by the phone's `sign` key, three parts: the header, the 1120-byte encapsulated key and the encrypted day key: its 32 raw bytes, 48 bytes with the tag.

```json
{ "v": 1, "account": "…", "device": "…", "generation": 1, "key": "…", "day": 20787, "reader": "…" }
```

`reader` names the key that can open the copy, the card's `kem` or `recovery`: the base64 SHA-256 of `frame(["colota/reader/v1", public key])`. Every day key needs a copy for both. A day key may serve every UTC day of its calendar month, so a reader opens one key per month instead of one per day; its copies name the first day it serves. The encryption is HPKE (RFC 9180) in base mode with X-Wing (KEM ID `0x647a`), HKDF-SHA256 and AES-256-GCM. The info is the bytes of `colota/key-copy/v1` followed by the SHA-256 of the header. The additional data is empty.

## Adoption

Label `colota/adoption/v1`, signed by the new phone's `sign` key during a phone switch, one per day with blocks:

```json
{ "v": 1, "account": "…", "device": "…", "generation": 2, "day": 20787, "blocks": ["…"] }
```

`device` and `generation` are the new card's. `blocks` lists the hashes of every block stored for that day, sorted as base64 text. Readers trust a block of an older generation only if the current adoption of its day lists its hash.

## Read Request

Label `colota/read/v1`, signed by `root`:

```json
{ "v": 1, "account": "…", "device": "0f5c3d2e-8a71-4b6c-9e10-2d4f6a8b0c1e", "until": 1796085000 }
```

`device` and `account` are the device ID and the account ID the server gives at `GET /v1/device`. `until` is Unix seconds, in the future and at most an hour ahead.

## Delete Request

Label `colota/delete/v1`, signed by the recording phone's `sign` key:

```json
{ "v": 1, "account": "…", "device": "…", "from": 20787, "to": 20787, "until": 1796085000 }
```

`device` is the card's device ID. `from` and `to` are days, and `until` follows the read request's rule.
