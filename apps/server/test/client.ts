/** The phone's side of the encryption: day keys, sealed blocks and a copy of each day key for every reader. */
import { Aes256Gcm, CipherSuite, DhkemX25519HkdfSha256, HkdfSha256 } from "@hpke/core"
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto"
import { verifySigned } from "../src/keys.ts"
import { blockHeader, copyHeader, newPhone, nextPhone, type Phone, signed } from "./phone.ts"

const suite = new CipherSuite({ kem: new DhkemX25519HkdfSha256(), kdf: new HkdfSha256(), aead: new Aes256Gcm() })
// The header goes into info, not associated data: Tink's HybridEncrypt seals with empty associated data.
const copyInfo = (header: Buffer) =>
  Buffer.concat([Buffer.from("colota/key-copy/v1"), createHash("sha256").update(header).digest()])

export type Point = { time: number; lat: number; lon: number }
export type Day = { day: number; inventory: { hash: string; key: string; block?: string }[]; keyCopies: string[] }

async function readerKeys() {
  const pair = await suite.kem.generateKeyPair()
  return { pair, raw: Buffer.from(await suite.kem.serializePublicKey(pair.publicKey)).toString("base64") }
}

export const privateBytes = async (pair: CryptoKeyPair) =>
  Buffer.from(await suite.kem.serializePrivateKey(pair.privateKey))

/** A phone that keeps its private keys, so it and the recovery key can open what it sealed. */
export async function encryptingPhone() {
  const kem = await readerKeys()
  const recovery = await readerKeys()
  return { ...newPhone(kem.raw, recovery.raw), kem: kem.pair, recovery: recovery.pair }
}
export type EncryptingPhone = Phone & { kem: CryptoKeyPair; recovery: CryptoKeyPair }

/** The phone that takes over with the recovery key, with a new key of its own. */
export async function nextEncryptingPhone(phone: EncryptingPhone): Promise<EncryptingPhone> {
  const kem = await readerKeys()
  return { ...nextPhone(phone, { kem: kem.raw }), kem: kem.pair, recovery: phone.recovery }
}

export async function sealCopy(phone: Phone, reader: string, day: number, key: string, dayKey: Buffer) {
  const header = copyHeader(phone, reader, { key, day })
  const recipientPublicKey = await suite.kem.deserializePublicKey(Buffer.from(reader, "base64"))
  const { enc, ct } = await suite.seal({ recipientPublicKey, info: copyInfo(header) }, dayKey)
  return signed("colota/key-copy/v1", [header, Buffer.from(enc), Buffer.from(ct)], phone.signKey)
}

/** One day's points under a new day key, with copies of the key for the phone and the recovery key. */
export async function sealDay(phone: Phone, day: number, points: Point[]) {
  const dayKey = randomBytes(32)
  const key = randomBytes(16).toString("base64")
  const header = blockHeader(phone, { day, key, first: 1, last: points.length })
  const iv = randomBytes(12)
  const cipher = createCipheriv("aes-256-gcm", dayKey, iv).setAAD(header)
  const sealed = Buffer.concat([cipher.update(JSON.stringify(points)), cipher.final(), cipher.getAuthTag()])
  return {
    dayKey,
    key,
    block: signed("colota/block/v1", [header, iv, sealed], phone.signKey),
    keyCopies: await Promise.all(
      [phone.card.kem, phone.card.recovery].map((reader) => sealCopy(phone, reader, day, key, dayKey))
    )
  }
}

/**
 * A day as `GET /v1/days?blocks=true` returns it, opened with the reader's private key. Not the app's checks: it trusts
 * one signing key and ignores generations, adoptions and `replaces`.
 */
export async function openDay(phone: Phone, day: Day, reader: CryptoKeyPair) {
  const signer = Buffer.from(phone.card.sign, "base64")
  const dayKeys = new Map<string, Buffer>()
  for (const copy of day.keyCopies) {
    const [header, enc, ct] = verifySigned(signer, "colota/key-copy/v1", Buffer.from(copy, "base64"), 3)!
    const opened = await suite.open({ recipientKey: reader, enc, info: copyInfo(header) }, ct)
    dayKeys.set(JSON.parse(header.toString()).key, Buffer.from(opened))
  }
  const points = day.inventory.map(({ block }) => {
    const [header, iv, sealed] = verifySigned(signer, "colota/block/v1", Buffer.from(block!, "base64"), 3)!
    const signedHeader = JSON.parse(header.toString())
    if (signedHeader.day !== day.day) throw new Error("A block of another day")
    const decipher = createDecipheriv("aes-256-gcm", dayKeys.get(signedHeader.key)!, iv).setAAD(header)
    decipher.setAuthTag(sealed.subarray(-16))
    return JSON.parse(Buffer.concat([decipher.update(sealed.subarray(0, -16)), decipher.final()]).toString())
  })
  return { points: points.flat() as Point[], dayKeys }
}
