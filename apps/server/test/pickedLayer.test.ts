import assert from "node:assert/strict"
import { type TestContext, test } from "node:test"
import type { MapLayer } from "../web/src/api/map.ts"
import { isOnMap, keepOnMap, keepPicked, pickedLayer } from "../web/src/components/features/map/pickedLayer.ts"

const layer = (id: string): MapLayer => ({
  id,
  type: "style",
  name: id,
  url: "https://tiles.example.org/style.json",
  attribution: "© Example",
  minZoom: 0,
  maxZoom: 19
})
const [aerial, hiking] = [layer("aerial"), layer("hiking")]

function browserStorage(t: TestContext, storage: object | (() => never)) {
  const before = Object.getOwnPropertyDescriptor(globalThis, "localStorage")
  const value = typeof storage === "function" ? { get: storage as () => never } : { value: storage }
  Object.defineProperty(globalThis, "localStorage", { configurable: true, ...value })
  t.after(() => before && Object.defineProperty(globalThis, "localStorage", before))
}

function storageInMemory() {
  const items = new Map<string, string>()
  return {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
    removeItem: (key: string) => void items.delete(key)
  }
}

test("the next map opens on the layer picked last, until the basemap is picked again", (t) => {
  browserStorage(t, storageInMemory())
  assert.equal(pickedLayer([aerial, hiking]), null)

  keepPicked(hiking)
  assert.equal(pickedLayer([aerial, hiking]), hiking)

  keepPicked(null)
  assert.equal(pickedLayer([aerial, hiking]), null)
})

test("a picked layer an admin deleted gives the basemap", (t) => {
  browserStorage(t, storageInMemory())
  keepPicked(hiking)

  assert.equal(pickedLayer([aerial]), null)
})

test("the map shows photos, hillshade and terrain each only once it is switched on, and remembers it", (t) => {
  browserStorage(t, storageInMemory())
  const shown = () => (["photos", "hillshade", "terrain"] as const).filter(isOnMap)
  assert.deepEqual(shown(), [])

  keepOnMap("terrain", true)
  assert.deepEqual(shown(), ["terrain"])

  keepOnMap("photos", true)
  keepOnMap("terrain", false)
  assert.deepEqual(shown(), ["photos"])
})

test("a browser that blocks site data still opens the map", (t) => {
  browserStorage(t, () => {
    throw new Error("SecurityError")
  })

  keepPicked(aerial)
  assert.equal(pickedLayer([aerial]), null)
  keepOnMap("photos", true)
  assert.equal(isOnMap("photos"), false)
})
