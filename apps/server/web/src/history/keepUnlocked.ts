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
      const transaction = database.transaction(STORE, mode)
      const request = use(transaction.objectStore(STORE))
      // A request that worked can still be lost, as on a full disk, so only the committed transaction counts.
      transaction.oncomplete = () => resolve(request.result)
      transaction.onabort = () => reject(transaction.error)
      database.close()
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
    if (sealed) return await openSealedKey(key, fromBase64(sealed))
    // The server's half is gone after 7 days or a sign-out elsewhere, and this half opens nothing without it.
    await forgetHere(email)
    return null
  } catch {
    return null
  }
}

/** Ends keeping unlocked; the sealed key is useless without this browser's key, so either half is enough. */
export async function forget(email: string): Promise<void> {
  await Promise.allSettled([forgetHere(email), forgetKeptKey()])
}

/** Deletes this browser's half alone, for when the server's half is gone already. */
export const forgetHere = (email: string) => inStore("readwrite", (store) => store.delete(idOf(email)))
