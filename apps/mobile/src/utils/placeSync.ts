/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { EMPTY_LIST, withPlace, withoutPlace, type NamedPlace, type PlaceList } from "@colota/shared"
import ColotaServerService from "../services/ColotaServerService"
import NativeLocationService from "../services/NativeLocationService"
import { logger } from "./logger"
import { listOf, textOf } from "./placeStore"

const TRIES = 3
const FOCUS_GAP_MS = 60_000

const samePlace = (a: NamedPlace, b: NamedPlace) =>
  a.name === b.name &&
  a.latitude === b.latitude &&
  a.longitude === b.longitude &&
  a.radius === b.radius &&
  a.added === b.added

/**
 * The `server` list with every change the phone made since the `synced` one: a place named, renamed, moved or deleted
 * on the phone wins over the server's, and a place the phone didn't touch stays as the server has it. Without a synced
 * list, as at the first sync or after a restore, the phone only adds the places the server doesn't hold.
 */
export function rebased(synced: PlaceList | null, local: PlaceList, server: PlaceList): PlaceList {
  if (!synced) {
    const held = new Set(server.places.map((place) => place.id))
    return local.places.reduce((merged, place) => (held.has(place.id) ? merged : withPlace(merged, place)), server)
  }
  const before = new Map(synced.places.map((place) => [place.id, place]))
  const kept = new Set(local.places.map((place) => place.id))
  let merged = server
  for (const place of local.places) {
    const was = before.get(place.id)
    if (!was || !samePlace(was, place)) merged = withPlace(merged, place)
  }
  for (const place of synced.places) {
    if (!kept.has(place.id)) merged = withoutPlace(merged, place.id)
  }
  return merged
}

const isConflict = (err: unknown) => (err as { code?: string }).code === "E_REFUSED" && (err as Error).message === "409"

/** The native code or the error's name, never server text. */
const failure = (err: unknown) => (err as { code?: string }).code ?? (err instanceof Error ? err.name : "unknown")

/** The new version, or null when another writer stored a list after `version`. */
async function stored(version: number, list: string): Promise<number | null> {
  try {
    return await ColotaServerService.storePlaces(version, list)
  } catch (err) {
    if (isConflict(err)) return null
    throw err
  }
}

/** One sync; whether it changed the phone's list. */
async function syncOnce(): Promise<boolean> {
  for (let tries = 1; tries <= TRIES; tries++) {
    const pulled = await ColotaServerService.pullPlaces()
    if (!pulled) return false
    const local = await NativeLocationService.getPlaces()
    const server = listOf(pulled.list)
    // A server behind the synced list was rolled back and one without a list holds none to delete from, so a place
    // it lacks wasn't deleted.
    const rolledBack = pulled.list === null || pulled.version < pulled.syncedVersion
    const synced = pulled.synced === null || rolledBack ? null : listOf(pulled.synced)
    const merged = rebased(synced, listOf(local), server)
    const text = textOf(merged)
    const version = merged !== server && text !== pulled.list ? await stored(pulled.version, text) : pulled.version
    if (version !== null) {
      const changed = text !== (local ?? textOf(EMPTY_LIST))
      if (!changed || (await NativeLocationService.savePlaces(local, text))) {
        if (version !== pulled.syncedVersion || text !== pulled.synced) {
          await ColotaServerService.keepSyncedPlaces(version, text)
        }
        return changed
      }
    }
  }
  logger.warn("[placeSync] The places kept changing while syncing")
  return false
}

let running: Promise<boolean> | null = null
let again = false
let lastStart = -Infinity

async function rounds(): Promise<boolean> {
  let changed = false
  do {
    again = false
    lastStart = Date.now()
    try {
      changed = (await syncOnce()) || changed
    } catch (err) {
      logger.warn("[placeSync] Syncing the places stopped:", failure(err))
    }
  } while (again)
  running = null
  return changed
}

/**
 * Syncs the named places with Colota Server on a phone that records to the account: the server's list gets every
 * change made here since the last sync, and the phone stores the result. Resolves whether the sync changed the phone's
 * list and never rejects. A sync on focus waits `FOCUS_GAP_MS` after the last one; one `afterSave` always runs, after
 * a sync already running.
 */
export function syncPlaces(afterSave = false): Promise<boolean> {
  if (running) {
    if (afterSave) again = true
    return running
  }
  if (!afterSave && Date.now() - lastStart < FOCUS_GAP_MS) return Promise.resolve(false)
  running = rounds()
  return running
}
