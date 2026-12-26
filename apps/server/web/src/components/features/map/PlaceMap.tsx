/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { FeatureCollection } from "geojson"
import { type GeoJSONSource, LngLatBounds, Map as MapLibre } from "maplibre-gl"
import { useEffect, useRef } from "react"
import { MAP_ANIMATION_DURATION_MS } from "../../../../../../../packages/shared/src/map.ts"
import { circleOf } from "../../../places/circle.ts"
import { mapName } from "../history/entryText.ts"
import { MapCredits } from "./MapCredits.tsx"
import { useMapCredits } from "../../../hooks/useMapCredits.ts"
import { DARK, MAP_PADDING, styleOf, token, transformRequest } from "./mapSetup.ts"
import { ZoomButtons } from "./ZoomButtons.tsx"
import "./DayMap.css"
import "./PlaceMap.css"
import "./PlaceMapFrame.css"

/** A place to draw: its circle, its centre and, given a name, a label under it. */
type MapPlace = { latitude: number; longitude: number; radius: number; name?: string }

type Props = {
  places: MapPlace[]
  label: string
  /** Lets the map be moved and zoomed, with its buttons and credits on it; without it the map only shows. */
  interactive?: boolean
}

function featuresOf(places: MapPlace[]): FeatureCollection {
  return {
    type: "FeatureCollection",
    features: places.flatMap(({ latitude, longitude, radius, name }) => [
      {
        type: "Feature" as const,
        properties: {},
        geometry: { type: "Polygon" as const, coordinates: [circleOf(latitude, longitude, radius)] }
      },
      {
        type: "Feature" as const,
        properties: { name: name === undefined ? "" : mapName(name) },
        geometry: { type: "Point" as const, coordinates: [longitude, latitude] }
      }
    ])
  }
}

function addLayers(map: MapLibre, places: MapPlace[]) {
  const [card, primary, text] = [token("--color-card"), token("--color-primary"), token("--color-text")]
  map.addSource("place", { type: "geojson", data: featuresOf(places) })
  map.addLayer({
    id: "place-area",
    type: "fill",
    source: "place",
    filter: ["==", ["geometry-type"], "Polygon"],
    paint: { "fill-color": primary, "fill-opacity": 0.12 }
  })
  map.addLayer({
    id: "place-edge",
    type: "line",
    source: "place",
    filter: ["==", ["geometry-type"], "Polygon"],
    paint: { "line-color": primary, "line-width": 2, "line-dasharray": [3, 2] }
  })
  map.addLayer({
    id: "place-centre",
    type: "circle",
    source: "place",
    filter: ["==", ["geometry-type"], "Point"],
    paint: { "circle-radius": 6, "circle-color": card, "circle-stroke-color": primary, "circle-stroke-width": 3 }
  })
  map.addLayer({
    id: "place-name",
    type: "symbol",
    source: "place",
    filter: ["==", ["geometry-type"], "Point"],
    layout: {
      "text-field": ["get", "name"],
      // maps.mxd.codes serves only Noto Sans glyphs.
      "text-font": ["Noto Sans Bold"],
      "text-size": 13,
      "text-anchor": "top",
      "text-offset": [0, 0.8]
    },
    paint: { "text-color": text, "text-halo-color": card, "text-halo-width": 2 }
  })
}

function fit(map: MapLibre, places: MapPlace[], interactive: boolean, animate: boolean) {
  const ring = places.flatMap(({ latitude, longitude, radius }) => circleOf(latitude, longitude, radius))
  const bounds = ring.reduce((box, point) => box.extend(point), new LngLatBounds(ring[0], ring[0]))
  map.fitBounds(bounds, {
    padding: interactive ? MAP_PADDING : 32,
    maxZoom: 17,
    animate,
    duration: MAP_ANIMATION_DURATION_MS
  })
}

/** Places with the circles within which a stay takes their names, fitted to show them all. */
export function PlaceMap({ places, label, interactive = false }: Props) {
  const container = useRef<HTMLDivElement>(null)
  const map = useRef<MapLibre | null>(null)
  const { credits, watch } = useMapCredits(null)
  const latest = useRef(places)
  latest.current = places

  useEffect(() => {
    const created = new MapLibre({
      container: container.current!,
      style: styleOf(null),
      transformRequest,
      attributionControl: false,
      interactive,
      center: [latest.current[0].longitude, latest.current[0].latitude],
      zoom: 16
    })
    map.current = created
    watch(created)
    fit(created, latest.current, interactive, false)
    created.on("style.load", () => addLayers(created, latest.current))
    const theme = () => created.setStyle(styleOf(null))
    DARK.addEventListener("change", theme)
    return () => {
      DARK.removeEventListener("change", theme)
      created.remove()
      map.current = null
    }
  }, [interactive])

  const shape = JSON.stringify(places)
  useEffect(() => {
    const current = map.current!
    ;(current.getSource("place") as GeoJSONSource | undefined)?.setData(featuresOf(latest.current))
    fit(current, latest.current, interactive, true)
  }, [shape])

  return (
    <figure className={interactive ? "place-map interactive" : "place-map"}>
      <div ref={container} className="place-map-canvas" role={interactive ? "region" : "img"} aria-label={label} />
      {interactive && (
        <div className="day-map-controls">
          <ZoomButtons map={map} />
        </div>
      )}
      {credits.length > 0 && (
        <figcaption>
          <MapCredits credits={credits} />
        </figcaption>
      )}
    </figure>
  )
}
