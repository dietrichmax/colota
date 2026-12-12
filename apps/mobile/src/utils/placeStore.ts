/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { EMPTY_LIST, placeListOf, type PlaceList } from "@colota/shared"
import NativeLocationService from "../services/NativeLocationService"

const TRIES = 3

/** The stored list isn't one this app reads, so writing over it would lose it. */
export class UnreadablePlaces extends Error {}

function listOf(text: string | null): PlaceList {
  if (text === null) return EMPTY_LIST
  let fields: unknown
  try {
    fields = JSON.parse(text)
  } catch {
    throw new UnreadablePlaces()
  }
  const list = placeListOf(fields)
  if (!list) throw new UnreadablePlaces()
  return list
}

/** The named places stored on the phone. */
export async function readPlaces(): Promise<PlaceList> {
  return listOf(await NativeLocationService.getPlaces())
}

/**
 * Reads the list, applies `change` and stores it. When the list changed in between it reads that one and applies
 * `change` to it, so neither write drops the other's place.
 */
export async function changePlaces(change: (list: PlaceList) => PlaceList): Promise<PlaceList> {
  for (let tries = 1; ; tries++) {
    const stored = await NativeLocationService.getPlaces()
    const changed = change(listOf(stored))
    const text = JSON.stringify({ ...changed.fields, places: changed.entries })
    if (await NativeLocationService.savePlaces(stored, text)) return changed
    if (tries === TRIES) throw new Error("The places kept changing while saving")
  }
}
