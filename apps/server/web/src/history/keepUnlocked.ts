/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { forgetKeptKey, readKeptKey, storeKeptKey } from "../api/account.ts"
import { fromBase64 } from "./bytes.ts"
import { openSealedKey, sealKey } from "./keptKey.ts"

const DATABASE = "colota"
const STORE = "keptKeys"

function inStore<T>(mode: IDBTransactionMode, use: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const opening = indexedDB.open(DATABASE, 1)
    opening.onupgradeneeded = () => opening.result.createObjectStore(STORE)
    opening.onerror = () => reject(opening.error)
    opening.onsuccess = () => {
      const database = opening.result
      const request = use(database.transaction(STORE, mode).objectStore(STORE))
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
      request.transaction!.oncomplete = () => database.close()
    }
  })
}

const idOf = (email: string) => email.toLowerCase()

/**
 * Keeps the history unlocked in this browser: the key that opens it here, the sealed recovery key on the server. On
 * failure it forgets both, since a PUT whose answer got lost may still have stored the key.
 */
export async function keepUnlocked(email: string, recoveryKey: Uint8Array): Promise<boolean> {
  try {
    const { key, sealed } = await sealKey(recoveryKey)
    await inStore("readwrite", (store) => store.put(key, idOf(email)))
    if (await storeKeptKey(btoa(String.fromCharCode(...sealed)))) return true
  } catch {
    // Forgotten below.
  }
  await forget(email)
  return false
}

/** The recovery key this browser kept, or null after Lock, sign-out, 7 days or on another browser. */
export async function reopen(email: string): Promise<Uint8Array | null> {
  try {
    const key = await inStore<CryptoKey | undefined>("readonly", (store) => store.get(idOf(email)))
    if (!key) return null
    const sealed = await readKeptKey()
    return sealed ? await openSealedKey(key, fromBase64(sealed)) : null
  } catch {
    return null
  }
}

/** Ends keeping unlocked; the sealed key is useless without this browser's key, so either half is enough. */
export async function forget(email: string): Promise<void> {
  await Promise.allSettled([inStore("readwrite", (store) => store.delete(idOf(email))), forgetKeptKey()])
}
