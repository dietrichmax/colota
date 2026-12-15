# Server fixtures

Test vectors for the objects a phone sends to Colota Server, described in `apps/server/FORMATS.md`. `v2.json` holds one account with one phone, which uploads a sync block, the day block that replaces it and the day's summary, both with a split and a merge.

- `account`, `device` - the account ID and the phone ID the blocks carry
- `seed` - the recovery `words`, the `seed` they encode and the `block` key and `keyCheck` derived from it
- `blocks` - each block's `header`, its `bytes` and `hash`, the `points` (a summary's with `count` and `path`), the `zones` and `notes` lists, the trip `edits` (the index of the point after the boundary, the seconds back to the point before and the action), the encoded points (`encoded`) and the padded `plaintext`
- `password` - an email address and a password with a decomposed `ä`, the `loginKey` and `unlockKey` they give and the seed wrapped with that unlock key (`wrappedKey`)
- `unlock` - a phone unlock: the request `id`, the one-time `key`, the QR `code` and the `sealed` answer, which holds the seed
- `live` - a live link's `id` and `key`, the fragment that opens it (`link`) and one live block of the morning's two points, with its `header`, `bytes`, `points`, `zones`, the empty `notes` list, `encoded` and `plaintext`
- `status` - a phone's status for the server device `id`: its `fields`, the `plaintext` padded with spaces and the `bytes` sealed under the block key
- `places` - the account's named places: home and the bakery the day's note names, kept apart, their `fields`, the `plaintext` padded with spaces to 1 KiB and the `bytes` sealed under the block key
- `tripEdits` - the account's trip edits: a merge over the day's split and none over its merge, their `fields`, the `plaintext` padded with spaces to 1 KiB and the `bytes` sealed under the block key

`apps/server/test/writeFixtures.ts` writes the file from fixed inputs (`npm run fixtures` in `apps/server`), IVs included, so running it again changes nothing. An encoder must produce `encoded` exactly, while its deflate output may differ. A decoder must open `bytes` and get back `plaintext`, `encoded` and `points`.

`apps/server/test/fixtures.test.ts` checks the words, keys, blocks, wrapped seed, unlock answer, live block, status, places and trip edits with Node's own crypto and that the server accepts the account, every block, the status, the places and the trip edits; `test/password.test.ts` derives `password` with the web UI's code, `test/phoneUnlock.test.ts` opens `unlock` with it, `test/liveViewer.test.ts` reads `live`, `test/deviceStatus.test.ts` reads `status`, `test/placeList.test.ts` reads `places` and `test/tripEdits.test.ts` reads `tripEdits`. The app's `ColotaObjectsTest` rebuilds the blocks and the unlock answer byte for byte and `BrowserReadingTest` checks `password` against the app's `PasswordKeys`. Until the first server release a format change replaces the file in the same PR as the spec and the server. After it, a released file stays as it is and a changed format gets new labels and a new file.
