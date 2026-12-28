/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { FeatureCollection } from "geojson"
import { type FilterSpecification, type GeoJSONSource, LngLatBounds, Map as MapLibre } from "maplibre-gl"
import { useEffect, useRef, useState } from "react"
import { MAP_ANIMATION_DURATION_MS } from "../../../../../../../packages/shared/src/map.ts"
import { circleOf } from "../../../places/circle.ts"
import { mapName } from "../history/entryText.ts"
import { CompassButton } from "./CompassButton.tsx"
import { FloatingCredits } from "./FloatingCredits.tsx"
import { MapCredits } from "./MapCredits.tsx"
import { useMapCredits } from "../../../hooks/useMapCredits.ts"
import { useMapProblem } from "../../../hooks/useMapProblem.ts"
import { useSheetPan } from "../../../hooks/useSheetPan.ts"
import type { SheetPosition } from "../../ui/sheetPosition.ts"
import { DARK, paddingOver, styleOf, token, transformRequest } from "./mapSetup.ts"
import { MapUnavailable } from "./MapUnavailable.tsx"
import { ZoomButtons } from "./ZoomButtons.tsx"
import "./DayMap.css"
import "./PlaceMap.css"
import "./PlaceMapFrame.css"

/** A place to draw: its circle, its centre and, given a name, a label under it. */
type MapPlace = { id?: string; latitude: number; longitude: number; radius: number; name?: string }

type Props = {
  places: MapPlace[]
  label: string
  /** Lets the map be moved and zoomed, with its buttons and credits on it; without it the map only shows. */
  interactive?: boolean
  /** Where a phone's sheet over an interactive map stands; left out without one. */
  sheet?: SheetPosition
  /** The place whose circle an interactive map draws; the others show their pin alone. */
  marked?: string | null
  onMark?: (id: string | null) => void
  onOpen?: (id: string) => void
}

function featuresOf(places: MapPlace[]): FeatureCollection {
  return {
    type: "FeatureCollection",
    features: places.flatMap(({ id, latitude, longitude, radius, name }) => [
      {
        type: "Feature" as const,
        properties: { id },
        geometry: { type: "Polygon" as const, coordinates: [circleOf(latitude, longitude, radius)] }
      },
      {
        type: "Feature" as const,
        properties: { id, name: name === undefined ? "" : mapName(name) },
        geometry: { type: "Point" as const, coordinates: [longitude, latitude] }
      }
    ])
  }
}

const PINS = ["place-centre", "place-name"]

/** Shows the circle of the marked place alone and fills its ring. */
function mark(map: MapLibre, marked: string | null) {
  const area: FilterSpecification = ["all", ["==", ["geometry-type"], "Polygon"], ["==", ["get", "id"], marked]]
  for (const layer of ["place-area", "place-edge"]) map.setFilter(layer, area)
  const [card, primary] = [token("--color-card"), token("--color-primary")]
  map.setPaintProperty("place-centre", "circle-color", ["case", ["==", ["get", "id"], marked], primary, card])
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

type Shown = Pick<Props, "places" | "interactive" | "sheet">

function fit(map: MapLibre, { places, interactive, sheet }: Shown, animate: boolean) {
  const ring = places.flatMap(({ latitude, longitude, radius }) => circleOf(latitude, longitude, radius))
  const bounds = ring.reduce((box, point) => box.extend(point), new LngLatBounds(ring[0], ring[0]))
  map.fitBounds(bounds, {
    padding: interactive ? paddingOver(map, sheet) : 32,
    absolutePadding: true,
    maxZoom: 17,
    animate,
    duration: MAP_ANIMATION_DURATION_MS
  })
}

/** Places with the circles within which a stay takes their names, fitted to show them all. */
export function PlaceMap({ places, label, interactive = false, sheet, marked = null, onMark, onOpen }: Props) {
  const container = useRef<HTMLDivElement>(null)
  const map = useRef<MapLibre | null>(null)
  const [shownMap, setShownMap] = useState<MapLibre | null>(null)
  const { credits, watch } = useMapCredits(null)
  const { problem, watch: watchProblem, retry } = useMapProblem(map)
  const latest = useRef({ places, marked, onMark, onOpen })
  latest.current = { places, marked, onMark, onOpen }

  useEffect(() => {
    const created = new MapLibre({
      container: container.current!,
      style: styleOf(null),
      transformRequest,
      attributionControl: false,
      interactive,
      center: [places[0].longitude, places[0].latitude],
      zoom: 16
    })
    map.current = created
    setShownMap(created)
    watch(created)
    watchProblem(created)
    fit(created, { places, interactive, sheet }, false)
    created.on("style.load", () => {
      const { places, marked } = latest.current
      addLayers(created, places)
      if (interactive) mark(created, marked)
    })
    if (interactive) {
      created.on("mousemove", PINS, ({ features }) => {
        created.getCanvas().style.cursor = "pointer"
        latest.current.onMark?.(features![0].properties.id)
      })
      created.on("mouseleave", PINS, () => {
        created.getCanvas().style.cursor = ""
        latest.current.onMark?.(null)
      })
      created.on("click", PINS, ({ features }) => latest.current.onOpen?.(features![0].properties.id))
    }
    const theme = () => created.setStyle(styleOf(null))
    DARK.addEventListener("change", theme)
    return () => {
      DARK.removeEventListener("change", theme)
      created.remove()
      map.current = null
    }
  }, [interactive])

  useSheetPan(map, sheet)

  const shape = JSON.stringify(places)
  useEffect(() => {
    const current = map.current!
    ;(current.getSource("place") as GeoJSONSource | undefined)?.setData(featuresOf(places))
    fit(current, { places, interactive, sheet }, true)
  }, [shape])

  useEffect(() => {
    if (interactive && map.current!.getLayer("place-centre")) mark(map.current!, marked)
  }, [marked])

  return (
    <figure className={interactive ? "place-map interactive" : "place-map"}>
      <div
        ref={container}
        className="place-map-canvas"
        role={interactive ? "region" : "img"}
        aria-label={label}
        tabIndex={interactive ? undefined : -1}
        inert={problem !== null}
      />
      {problem && (
        <div className="place-map-canvas">
          <MapUnavailable busy={problem === "retrying"} onRetry={() => retry(styleOf(null))} />
        </div>
      )}
      {interactive && !problem && (
        <div className="day-map-controls">
          {sheet === undefined && <ZoomButtons map={map} />}
          {shownMap && <CompassButton map={shownMap} />}
        </div>
      )}
      {!problem && interactive && <FloatingCredits credits={credits} />}
      {!problem && !interactive && credits.length > 0 && (
        <figcaption>
          <MapCredits credits={credits} />
        </figcaption>
      )}
    </figure>
  )
}
