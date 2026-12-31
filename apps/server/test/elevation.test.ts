import assert from "node:assert/strict"
import { EventEmitter } from "node:events"
import { test } from "node:test"
import type { LayerSpecification } from "maplibre-gl"
import { firstOverHillshade, SOURCES, watchElevation } from "../web/src/components/features/map/elevation.ts"

const vector = (id: string, type: "line" | "fill" | "symbol", layer: string) =>
  ({ id, type, source: "tiles", "source-layer": layer }) as LayerSpecification
const water = vector("water", "fill", "water")
const river = vector("river", "line", "waterway")
const names = vector("names", "symbol", "place")

test("the hillshade goes over land and water, and under the roads", () => {
  const roads = ["transportation", "road", "streets"].map((layer) => vector(layer, "line", layer))

  for (const road of roads) assert.equal(firstOverHillshade([water, river, road, names]), road.id)
})

test("without roads the hillshade goes under the names", () => {
  assert.equal(firstOverHillshade([water, river, names]), "names")
})

test("over raster tiles the hillshade goes on top", () => {
  assert.equal(firstOverHillshade([{ id: "aerial", type: "raster", source: "aerial" }]), undefined)
})

function watched() {
  const map = new EventEmitter()
  const failed: string[] = []
  watchElevation(map as unknown as Parameters<typeof watchElevation>[0], (kind) => failed.push(kind))
  return {
    failed,
    fail: (sourceId?: string) => map.emit("error", { sourceId }),
    load: (sourceId: string, hasData: boolean) => map.emit("sourcedata", { sourceId, tile: { hasData: () => hasData } })
  }
}

test("only elevation tiles that fail before any came switch it off, or one lost tile would flatten the map", () => {
  const { failed, fail, load } = watched()
  load(SOURCES.terrain, true)
  fail(SOURCES.terrain)
  assert.deepEqual(failed, [])

  fail(SOURCES.hillshade)
  assert.deepEqual(failed, ["hillshade"])
})

test("a missing tile, as over the sea, counts as neither come nor failed", () => {
  const { failed, fail, load } = watched()
  load(SOURCES.terrain, false)
  assert.deepEqual(failed, [])

  fail(SOURCES.terrain)
  assert.deepEqual(failed, ["terrain"])
})

test("an error of the map itself leaves hillshade and terrain on", () => {
  const { failed, fail } = watched()
  fail("openmaptiles")
  fail()
  assert.deepEqual(failed, [])
})
