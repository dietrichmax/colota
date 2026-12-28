import assert from "node:assert/strict"
import { test } from "node:test"
import type { StoredList } from "../web/src/api/history.ts"
import { blockKeyOf } from "../web/src/history/keys.ts"
import { newPlaceId, PLACE_LIST } from "../web/src/places/placeList.ts"
import { changeList, openList, sealList, UnreadableList } from "../web/src/utils/sealedList.ts"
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
function server(first: StoredList, beforeWrite: (store: StoredList) => Promise<void> = async () => {}) {
  const store = { ...first }
  let writes = 0
  return {
    store,
    writes: () => writes,
    read: async () => ({ ...store }),
    write: async (version: number, sealed: string) => {
      writes++
      await beforeWrite(store)
      if (version !== store.version) return "changed" as const
      Object.assign(store, { version: version + 1, sealed })
      return store.version
    }
  }
}

const namesIn = async (sealed: string | null) =>
  (await openList(key, PLACE_LIST, sealed))!.places.map((place) => place.name)

test("a place named while a phone stored another is added to the phone's list, so neither is lost", async () => {
  const home = place("Home")
  let phoneWrote = false
  const remote = server(
    { version: 1, sealed: await sealList(key, PLACE_LIST, withPlace(EMPTY_LIST, home)) },
    async (store) => {
      if (phoneWrote) return
      phoneWrote = true
      const list = (await openList(key, PLACE_LIST, store.sealed))!
      Object.assign(store, { version: 2, sealed: await sealList(key, PLACE_LIST, withPlace(list, place("Office"))) })
    }
  )

  const saved = await changeList(key, PLACE_LIST, (list) => withPlace(list, place("Café")), remote)

  assert.deepEqual(await namesIn(remote.store.sealed), ["Home", "Office", "Café"])
  assert.equal(remote.store.version, 3)
  assert.deepEqual(
    saved.places.map((place) => place.name),
    ["Home", "Office", "Café"]
  )
})

test("saving gives up after three crossing writes instead of trying for ever", async () => {
  const remote = server({ version: 0, sealed: null }, async (store) => {
    store.version++
  })
  await assert.rejects(changeList(key, PLACE_LIST, (list) => withPlace(list, place("Café")), remote))
  assert.equal(remote.writes(), 3)
})

test("a stored list that doesn't open under this seed is never written over", async () => {
  const other = await blockKeyOf(new Uint8Array(32).fill(8))
  const remote = server({ version: 4, sealed: await sealList(other, PLACE_LIST, withPlace(EMPTY_LIST, place("Home"))) })
  await assert.rejects(
    changeList(key, PLACE_LIST, (list) => withPlace(list, place("Café")), remote),
    UnreadableList
  )
  assert.equal(remote.writes(), 0)
})

test("an edit that gives the list back as it was writes nothing, so another writer's version isn't pushed on", async () => {
  const remote = server({ version: 4, sealed: await sealList(key, PLACE_LIST, withPlace(EMPTY_LIST, place("Home"))) })
  await changeList(key, PLACE_LIST, (list) => list, remote)
  assert.equal(remote.writes(), 0)
  assert.equal(remote.store.version, 4)
})
