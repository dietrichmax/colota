/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { Map as MapLibre } from "maplibre-gl"
import { useCallback, useState } from "react"
import type { MapLayer } from "../api/map.ts"
import { type Credit, creditAreas, creditsFrom, creditsInView } from "../components/features/map/credits.ts"
import { typedCredits } from "../components/features/map/mapSetup.ts"

type Areas = NonNullable<ReturnType<typeof creditAreas>>
/** The areas of a style's sources, by the source's name in it. */
type AreasOf = Map<string, Areas>

function inView(map: MapLibre, id: string, areas: Areas): Credit[] {
  const source = map.getSource(id) as { tileSize?: number; maxzoom?: number; roundZoom?: boolean }
  const { tileSize = 512, maxzoom = Infinity, roundZoom } = source
  const zoom = map.getZoom() + Math.log2(512 / tileSize)
  // The zoom of the tiles MapLibre draws, which it rounds for raster tiles alone.
  const drawn = Math.min(Math.max(roundZoom ? Math.round(zoom) : Math.floor(zoom), 0), maxzoom)
  const bounds = map.getBounds()
  return creditsInView(areas, drawn, [bounds.getWest(), bounds.getSouth(), bounds.getEast(), bounds.getNorth()])
}

/** A source without an area in view keeps its own attribution. */
function creditsOf(map: MapLibre, areasOf: AreasOf): Credit[] {
  const named = Object.keys(map.getStyle()?.sources ?? {}).map((id) => {
    const areas = areasOf.get(id)
    const credits = areas ? inView(map, id, areas) : []
    return credits.length ? credits : creditsFrom(map.getSource(id)?.attribution)
  })
  return [...new Map(named.map((credits) => [JSON.stringify(credits), credits])).values()].flat()
}

/** The credits files a style names for its sources, under `colota:credits` in its metadata. */
function areaUrls(map: MapLibre): [string, string][] {
  const { metadata, sources = {} } = (map.getStyle() ?? {}) as { metadata?: any; sources?: object }
  return Object.entries(metadata?.["colota:credits"] ?? {}).filter(
    (named): named is [string, string] => named[0] in sources && typeof named[1] === "string"
  )
}

async function readAreas(url: string): Promise<Areas | null> {
  const res = await fetch(url)
  return res.ok ? creditAreas(await res.json()) : null
}

/** The credits of the map that shows: the admin's, or else the ones its style names, read from the map `watch` gets. */
export function useMapCredits(layer: MapLayer | null) {
  const [named, setNamed] = useState<Credit[]>([])
  const watch = useCallback((map: MapLibre) => {
    let areasOf: AreasOf = new Map()
    const read = () => {
      const credits = creditsOf(map, areasOf)
      setNamed((shown) => (JSON.stringify(shown) === JSON.stringify(credits) ? shown : credits))
    }
    map.on("style.load", () => {
      const current: AreasOf = new Map()
      areasOf = current
      read()
      for (const [id, url] of areaUrls(map)) {
        readAreas(url).then(
          (areas) => {
            if (!areas || areasOf !== current) return
            current.set(id, areas)
            read()
          },
          () => {}
        )
      }
    })
    map.on("moveend", () => areasOf.size && read())
    // A source's credits can come with its TileJSON, after the style.
    map.on("sourcedata", (event) => {
      if (event.sourceDataType === "metadata" && map.getSource(event.sourceId)?.attribution) read()
    })
  }, [])
  return { credits: typedCredits(layer) ?? named, watch }
}
