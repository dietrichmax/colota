/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { type ListAddress, readList, type StoredList, writeList } from "../api.ts"
import { concat, frame, fromBase64, jsonOf, text, toBase64 } from "../history/bytes.ts"

const MIN_PLAINTEXT = 1024
const MAX_PLAINTEXT = 256 * 1024
const TRIES = 3

/**
 * A list sealed under the block key and replaced whole (FORMATS.md): where it lives, its label and how its JSON reads.
 * `entries` is the stored array as it is, so a write keeps what this reader skips.
 */
export type ListKind<L extends AnyList> = ListAddress & {
  label: string
  empty: L
  listOf: (fields: unknown) => L | null
}

/** The list is too long to seal within 256 KiB. */
export class ListTooLong extends Error {}

/** The stored list doesn't open under this seed, so writing over it would lose it. */
export class UnreadableList extends Error {}

export type AnyList = { fields: Record<string, unknown>; entries: unknown[] }

/** The list sealed as `base64`, empty when nothing was stored yet, or null when it doesn't open under this key. */
export async function openList<L extends AnyList>(
  blockKey: CryptoKey,
  kind: ListKind<L>,
  base64: string | null
): Promise<L | null> {
  if (base64 === null) return kind.empty
  let fields: unknown
  try {
    const sealed = fromBase64(base64)
    const plaintext = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: sealed.subarray(0, 12), additionalData: frame([text.encode(kind.label)]) },
      blockKey,
      sealed.subarray(12)
    )
    fields = jsonOf(new Uint8Array(plaintext))
  } catch {
    return null
  }
  return kind.listOf(fields)
}

/** The list as FORMATS.md seals it: JSON padded with spaces to a power of two from 1 KiB, under the block key. */
export async function sealList<L extends AnyList>(blockKey: CryptoKey, kind: ListKind<L>, list: L): Promise<string> {
  const json = text.encode(JSON.stringify({ ...list.fields, [kind.field]: list.entries }))
  let size = MIN_PLAINTEXT
  while (size < json.length) size *= 2
  if (size > MAX_PLAINTEXT) throw new ListTooLong()
  const plaintext = new Uint8Array(size).fill(0x20)
  plaintext.set(json)
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const sealed = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: frame([text.encode(kind.label)]) },
    blockKey,
    plaintext
  )
  return toBase64(concat(iv, new Uint8Array(sealed)))
}

type ListStore = {
  read: () => Promise<StoredList>
  write: (version: number, sealed: string) => Promise<number | "changed">
}

const serverOf = (address: ListAddress): ListStore => ({
  read: () => readList(address),
  write: (version, sealed) => writeList(address, version, sealed)
})

/**
 * Reads the list, applies `change` and stores it, unless `change` gave the list back as it was. When another browser or
 * a phone stored a list in between, it reads that one and applies `change` to it, so neither write drops the other's
 * entry.
 */
export async function changeList<L extends AnyList>(
  blockKey: CryptoKey,
  kind: ListKind<L>,
  change: (list: L) => L,
  store: ListStore = serverOf(kind)
): Promise<L> {
  for (let tries = 1; ; tries++) {
    const stored = await store.read()
    const list = await openList(blockKey, kind, stored.sealed)
    if (!list) throw new UnreadableList()
    const changed = change(list)
    if (changed === list) return list
    const written = await store.write(stored.version, await sealList(blockKey, kind, changed))
    if (written !== "changed") return changed
    if (tries === TRIES) throw new Error(`The ${kind.path} kept changing while saving`)
  }
}
