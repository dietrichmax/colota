# Server fixtures

Test vectors for the objects a phone sends to Colota Server, described in `apps/server/FORMATS.md`. `v1.json` holds one account with two phones: the first uploads a sync block, the day block that replaces it and the day's summary, with copies of both day keys, and the second takes over with an adoption of both, then deletes the day.

- `keys` - the recovery `words` (`root` and `recovery` derive from them), Ed25519 keys as their 32-byte `seed`, X-Wing keys as their 32-byte `seed` and the `reader` a key copy names them by, each with its `public` key, and the day keys
- `cards`, `keyCopies`, `blocks`, `adoptions`, `readRequest`, `deleteRequest` - each object's `header` and its signed `bytes`
- `blocks` - also the hash, the `points` (a summary's with `count` and `path`), the `zones` and `notes` lists, the encoded points (`encoded`) and the padded `plaintext`
- `keyCopies` - also `eseed`, the 64 bytes X-Wing encapsulated with, for libraries that accept one in tests
- `now` - the time the read and delete requests were made
- `unlock` - a phone unlock: the request `id`, the browser's one-time X-Wing key as its `seed` and `public` key, the QR `code`, the `eseed` it was encapsulated with and the `sealed` answer, which holds `keys.recovery.seed`
- `password` - an email address and a password with a decomposed `ä`, the `loginKey` and `unlockKey` they give and the `recovery` seed wrapped with that unlock key (`wrappedKey`)

Ed25519 signatures need no randomness, so cards, adoptions and requests can be rebuilt from the seeds byte for byte. Blocks can be rebuilt from `plaintext` and the IV in `bytes`. An encoder must produce `encoded` exactly, while its deflate output may differ. A decoder must open `bytes` and get back `plaintext`, `encoded` and `points`.

`apps/server/test/fixtures.test.ts` checks the keys, the headers and the blocks against their bytes and that the server accepts every object; `test/password.test.ts` derives `password` with the web UI's code and `test/phoneUnlock.test.ts` opens `unlock` with it. The app's `ColotaObjectsTest` derives `root` and `recovery` from `words`, rebuilds every object byte for byte and opens the blocks and key copies. Until the first server release a format change replaces this file in the same PR as the spec and the server. After it, `v1.json` stays as it is and a changed format gets new labels and a new file.
