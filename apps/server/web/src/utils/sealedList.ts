/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { type ListAddress, readList, type StoredList, writeList } from "../api/history.ts"
import { openJson, sealJson } from "../history/sealedJson.ts"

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
  const fields = await openJson(blockKey, [kind.label], base64)
  return fields === null ? null : kind.listOf(fields)
}

export async function sealList<L extends AnyList>(blockKey: CryptoKey, kind: ListKind<L>, list: L): Promise<string> {
  const fields = { ...list.fields, [kind.field]: list.entries }
  const sealed = await sealJson(blockKey, [kind.label], fields, MAX_PLAINTEXT)
  if (sealed === null) throw new ListTooLong()
  return sealed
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
