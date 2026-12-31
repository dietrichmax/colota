/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { LayerSpecification, Map as MapLibre, RasterDEMSourceSpecification } from "maplibre-gl"
import { MAP_ELEVATION_URL } from "../../../../../../../packages/shared/src/map.ts"
import { own } from "./ownName.ts"

const SOURCE: RasterDEMSourceSpecification = {
  type: "raster-dem",
  tiles: [MAP_ELEVATION_URL],
  tileSize: 512,
  maxzoom: 12,
  encoding: "terrarium"
}

const HILLSHADE = own("hillshade")

/** The source of each; MapLibre draws a hillshade worse from the one the terrain uses. */
export const SOURCES = { hillshade: own("hillshade-elevation"), terrain: own("terrain-elevation") }

export type ElevationKind = keyof typeof SOURCES
export type Shown = Record<ElevationKind, boolean>

const isRoad = (layer: LayerSpecification) =>
  layer.type === "line" && /road|street|highway|transport/i.test(layer["source-layer"] ?? "")

/** The first road or name of a style, which the hillshade goes under. */
export const firstOverHillshade = (layers: LayerSpecification[]) =>
  layers.find((layer) => layer.type === "symbol" || isRoad(layer))?.id

/** Adds both to a style that just loaded. MapLibre loads no tile of theirs before one of them shows. */
export function addElevation(map: MapLibre, shown: Shown) {
  for (const id of Object.values(SOURCES)) map.addSource(id, SOURCE)
  map.addLayer(
    {
      id: HILLSHADE,
      type: "hillshade",
      source: SOURCES.hillshade,
      layout: { visibility: "none" },
      // Plain white glares on a dark map.
      paint: { "hillshade-exaggeration": 0.4, "hillshade-highlight-color": "rgba(255, 255, 255, 0.3)" }
    },
    firstOverHillshade(map.getStyle().layers)
  )
  showElevation(map, shown)
}

export function showElevation(map: MapLibre, { hillshade, terrain }: Shown) {
  // Another style is on its way, and gets them once it is there.
  if (!map.getLayer(HILLSHADE)) return
  map.setLayoutProperty(HILLSHADE, "visibility", hillshade ? "visible" : "none")
  if (terrain) map.setTerrain({ source: SOURCES.terrain })
  else if (map.getTerrain()?.source === SOURCES.terrain) map.setTerrain(null)
}

/** Reports tiles that fail before any of their source came; a later one leaves a gap and no more. */
export function watchElevation(map: Pick<MapLibre, "on">, onFail: (kind: ElevationKind) => void) {
  const arrived = new Set<ElevationKind>()
  const kindOf = (id?: string) => (["hillshade", "terrain"] as const).find((kind) => SOURCES[kind] === id)
  map.on("sourcedata", ({ sourceId, tile }) => {
    const kind = kindOf(sourceId)
    if (kind && tile?.hasData()) arrived.add(kind)
  })
  map.on("error", (event) => {
    const kind = kindOf((event as { sourceId?: string }).sourceId)
    if (kind && !arrived.has(kind)) onFail(kind)
  })
}
