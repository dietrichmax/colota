/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { readPlaces, writePlaces } from "../api.ts"
import { openPlaces, sealPlaces } from "./placeList.ts"
import type { PlaceList } from "../../../../../packages/shared/src/places.ts"

const TRIES = 3

/** The stored list doesn't open under this seed, so writing over it would lose it. */
export class UnreadablePlaces extends Error {}

type Store = { read: typeof readPlaces; write: typeof writePlaces }

/**
 * Reads the list, applies `change` and stores it, unless `change` gave the list back as it was. When another browser or
 * a phone stored a list in between, it reads that one and applies `change` to it, so neither write drops the other's
 * place.
 */
export async function changePlaces(
  blockKey: CryptoKey,
  change: (list: PlaceList) => PlaceList,
  store: Store = { read: readPlaces, write: writePlaces }
): Promise<PlaceList> {
  for (let tries = 1; ; tries++) {
    const stored = await store.read()
    const list = await openPlaces(blockKey, stored.places)
    if (!list) throw new UnreadablePlaces()
    const changed = change(list)
    if (changed === list) return list
    const written = await store.write(stored.version, await sealPlaces(blockKey, changed))
    if (written !== "changed") return changed
    if (tries === TRIES) throw new Error("The places kept changing while saving")
  }
}
