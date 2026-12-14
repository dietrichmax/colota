import assert from "node:assert/strict"
import { test } from "node:test"
import type { StoredPlaces } from "../web/src/api.ts"
import { blockKeyOf } from "../web/src/history/keys.ts"
import { changePlaces, UnreadablePlaces } from "../web/src/places/changePlaces.ts"
import { newPlaceId, openPlaces, sealPlaces } from "../web/src/places/placeList.ts"
import { EMPTY_LIST, type NamedPlace, withPlace } from "../../../packages/shared/src/places.ts"

const key = await blockKeyOf(new Uint8Array(32).fill(7))
const place = (name: string): NamedPlace => ({
  id: newPlaceId(),
  name,
  latitude: 52.52,
  longitude: 13.405,
  radius: 75,
  added: 1796026800
})

/** A server that keeps one list and refuses a write whose version is no longer the stored one, as PUT /api/places. */
function server(first: StoredPlaces, beforeWrite: (store: StoredPlaces) => Promise<void> = async () => {}) {
  const store = { ...first }
  let writes = 0
  return {
    store,
    writes: () => writes,
    read: async () => ({ ...store }),
    write: async (version: number, places: string) => {
      writes++
      await beforeWrite(store)
      if (version !== store.version) return "changed" as const
      Object.assign(store, { version: version + 1, places })
      return store.version
    }
  }
}

const namesIn = async (sealed: string | null) => (await openPlaces(key, sealed))!.places.map((place) => place.name)

test("a place named while a phone stored another is added to the phone's list, so neither is lost", async () => {
  const home = place("Home")
  let phoneWrote = false
  const remote = server({ version: 1, places: await sealPlaces(key, withPlace(EMPTY_LIST, home)) }, async (store) => {
    if (phoneWrote) return
    phoneWrote = true
    const list = (await openPlaces(key, store.places))!
    Object.assign(store, { version: 2, places: await sealPlaces(key, withPlace(list, place("Office"))) })
  })

  const saved = await changePlaces(key, (list) => withPlace(list, place("Café")), remote)

  assert.deepEqual(await namesIn(remote.store.places), ["Home", "Office", "Café"])
  assert.equal(remote.store.version, 3)
  assert.deepEqual(
    saved.places.map((place) => place.name),
    ["Home", "Office", "Café"]
  )
})

test("saving gives up after three crossing writes instead of trying for ever", async () => {
  const remote = server({ version: 0, places: null }, async (store) => {
    store.version++
  })
  await assert.rejects(changePlaces(key, (list) => withPlace(list, place("Café")), remote))
  assert.equal(remote.writes(), 3)
})

test("a stored list that doesn't open under this seed is never written over", async () => {
  const other = await blockKeyOf(new Uint8Array(32).fill(8))
  const remote = server({ version: 4, places: await sealPlaces(other, withPlace(EMPTY_LIST, place("Home"))) })
  await assert.rejects(
    changePlaces(key, (list) => withPlace(list, place("Café")), remote),
    UnreadablePlaces
  )
  assert.equal(remote.writes(), 0)
})

test("an edit that gives the list back as it was writes nothing, so another writer's version isn't pushed on", async () => {
  const remote = server({ version: 4, places: await sealPlaces(key, withPlace(EMPTY_LIST, place("Home"))) })
  await changePlaces(key, (list) => list, remote)
  assert.equal(remote.writes(), 0)
  assert.equal(remote.store.version, 4)
})
