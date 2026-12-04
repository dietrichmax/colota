import assert from "node:assert/strict"
import { argon2Sync, createDecipheriv, createHash, createPrivateKey, createPublicKey, hkdfSync } from "node:crypto"
import { readFileSync } from "node:fs"
import { test } from "node:test"
import { inflateRawSync } from "node:zlib"
import { frame, readerId } from "../src/keys.ts"
import { start } from "./phone.ts"

const fixture = JSON.parse(readFileSync(new URL("../../../fixtures/server/v1.json", import.meta.url), "utf8"))
const base64 = (text: string) => Buffer.from(text, "base64")

const ED25519_PKCS8 = Buffer.from("302e020100300506032b657004220420", "hex")
const privateKey = (seed: string) =>
  createPrivateKey({ key: Buffer.concat([ED25519_PKCS8, base64(seed)]), format: "der", type: "pkcs8" })
const publicOf = (seed: string) =>
  Buffer.from(createPublicKey(privateKey(seed)).export({ format: "jwk" }).x!, "base64url").toString("base64")

/** The parts of a signed object's body. The signature is the server's to check. */
function partsOf(bytes: Buffer) {
  const read = (from: Buffer) => {
    const parts: Buffer[] = []
    for (let at = 0; at < from.length; at += 4 + from.readUInt32BE(at)) {
      parts.push(from.subarray(at + 4, at + 4 + from.readUInt32BE(at)))
    }
    return parts
  }
  return read(read(bytes)[0])
}

/** The points of a block's `encoded` bytes, read as FORMATS.md describes them. */
function decode(encoded: Buffer, columns: string[]) {
  let at = 0
  const varint = () => {
    let value = 0
    for (let shift = 0; ; shift += 7) {
      const byte = encoded[at++]
      value += (byte & 127) * 2 ** shift
      if (byte < 128) return value
    }
  }
  const strings = () =>
    Array.from({ length: varint() }, () => {
      const length = varint()
      at += length
      return encoded.subarray(at - length, at).toString("utf8")
    })
  const count = varint()
  const [zones, notes] = [strings(), strings()]
  const points = Array.from({ length: count }, () => ({}) as Record<string, number>)
  for (const column of columns) {
    let previous = 0
    for (const point of points) {
      const zigzag = varint()
      previous = (previous + (zigzag % 2 ? -(zigzag + 1) / 2 : zigzag / 2)) | 0
      point[column] = previous
    }
  }
  assert.equal(at, encoded.length)
  return { zones, notes, points }
}

test("every key, header and point of the test vectors matches its bytes", () => {
  const { keys } = fixture
  for (const key of [keys.root, ...keys.phones.map((phone: { sign: object }) => phone.sign)]) {
    assert.equal(publicOf(key.seed), key.public)
  }
  // Node can't derive an X-Wing key; the app's ColotaObjectsTest does.
  for (const key of [keys.recovery, ...keys.phones.map((phone: { kem: object }) => phone.kem)]) {
    assert.equal(readerId(key.public).toString("base64"), key.reader)
  }
  const signed = [
    ...fixture.cards,
    ...fixture.keyCopies,
    ...fixture.blocks,
    ...fixture.adoptions,
    fixture.readRequest,
    fixture.deleteRequest
  ]
  for (const { header, bytes } of signed) assert.equal(partsOf(base64(bytes))[0].toString(), JSON.stringify(header))

  for (const block of fixture.blocks) {
    const bytes = base64(block.bytes)
    assert.equal(createHash("sha256").update(bytes).digest("base64"), block.hash)
    const [header, iv, sealed] = partsOf(bytes)
    const { key } = keys.days.find((day: { id: string }) => day.id === block.header.key)
    const decipher = createDecipheriv("aes-256-gcm", base64(key), iv).setAAD(header).setAuthTag(sealed.subarray(-16))
    const plaintext = Buffer.concat([decipher.update(sealed.subarray(0, -16)), decipher.final()])
    assert.equal(plaintext.toString("base64"), block.plaintext)
    assert.ok(plaintext.length >= 128 && (plaintext.length & (plaintext.length - 1)) === 0)
    const encoded = inflateRawSync(plaintext.subarray(4, 4 + plaintext.readUInt32BE(0)))
    assert.equal(encoded.toString("base64"), block.encoded)
    const columns = Object.keys(block.points[0])
    assert.deepEqual(decode(encoded, columns), { zones: block.zones, notes: block.notes, points: block.points })
  }
})

test("the password and email give the unlock key of the test vectors", () => {
  const { email, password, unlockKey } = fixture.password
  const argon = argon2Sync("argon2id", {
    message: Buffer.from(password.normalize("NFC")),
    nonce: createHash("sha256").update(`colota/password/v1:${email.toLowerCase()}`).digest(),
    memory: 65536,
    passes: 3,
    parallelism: 4,
    tagLength: 32
  })
  assert.equal(
    Buffer.from(hkdfSync("sha256", argon, Buffer.alloc(0), "colota/unlock/v1", 32)).toString("base64"),
    unlockKey
  )
})

test("the unlock key opens the wrapped recovery key of its own account only", () => {
  const wrapped = base64(fixture.password.wrappedKey)
  assert.equal(wrapped.length, 60)
  const open = (account: Buffer) => {
    const decipher = createDecipheriv("aes-256-gcm", base64(fixture.password.unlockKey), wrapped.subarray(0, 12))
      .setAAD(frame([Buffer.from("colota/wrapped-key/v1"), account]))
      .setAuthTag(wrapped.subarray(-16))
    return Buffer.concat([decipher.update(wrapped.subarray(12, -16)), decipher.final()]).toString("base64")
  }
  assert.equal(open(base64(fixture.cards[0].header.account)), fixture.keys.recovery.seed)
  assert.throws(() => open(Buffer.alloc(16)))
})

test("the server takes every object of the test vectors", async (t) => {
  const [first, second] = fixture.cards
  const phone = {
    card: first.header,
    cardBytes: base64(first.bytes),
    signKey: privateKey(fixture.keys.phones[0].sign.seed),
    rootKey: privateKey(fixture.keys.root.seed)
  }
  const server = await start(t, undefined, phone)
  const as = (token: string) => ({ authorization: `Bearer ${token}` })
  const { day } = fixture

  const copies = await server.send({
    keyCopies: fixture.keyCopies.map((copy: { bytes: string }) => base64(copy.bytes))
  })
  assert.deepEqual(
    copies.keyCopies.map((copy) => copy.result),
    ["stored", "stored", "stored", "stored"]
  )
  for (const block of fixture.blocks) {
    const { blocks } = await server.send({ blocks: [base64(block.bytes)] })
    assert.deepEqual(blocks, [{ hash: block.hash, result: "stored" }])
  }
  const read = await server.app.inject({ url: `/v1/days?from=${day}&to=${day}&blocks=true`, headers: as(server.token) })
  const [stored] = read.json().days
  assert.deepEqual(
    stored.inventory.map((entry: { block: string }) => entry.block),
    [fixture.blocks.at(-1).bytes]
  )
  const kemCopies = fixture.keyCopies.filter(
    (copy: { header: { reader: string } }) => copy.header.reader === fixture.keys.phones[0].kem.reader
  )
  assert.deepEqual(stored.keyCopies.toSorted(), kemCopies.map((copy: { bytes: string }) => copy.bytes).toSorted())

  // The requests carry a fixed device row ID and expiry, so the new phone gets that ID and the clock that time.
  const token = await server.pairPhone("New phone")
  const { device, until } = fixture.readRequest.header
  await server.superuser.query("update devices set id = $1 where name = 'New phone'", [device])
  t.mock.timers.enable({ apis: ["Date"], now: fixture.now * 1000 })
  const post = (url: string, payload: object) => server.app.inject({ method: "POST", url, headers: as(token), payload })
  assert.equal((await post("/v1/account/read", { request: fixture.readRequest.bytes })).statusCode, 204)
  const granted = await server.superuser.query(
    "select extract(epoch from read_until)::int as until from devices where id = $1",
    [device]
  )
  assert.equal(granted.rows[0].until, until)
  const adoptions = fixture.adoptions.map((adoption: { bytes: string }) => adoption.bytes)
  const switched = await post("/v1/account/switch", { card: second.bytes, adoptions })
  assert.equal(switched.statusCode, 201, switched.body)
  const deleted = await post("/v1/deletions", { request: fixture.deleteRequest.bytes })
  assert.equal(deleted.statusCode, 200, deleted.body)
  assert.equal((await server.superuser.query("select 1 from blocks")).rowCount, 0)
})
