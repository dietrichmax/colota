/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { FeatureCollection } from "geojson"
import {
  type ExpressionSpecification,
  type FilterSpecification,
  type GeoJSONSource,
  LngLatBounds,
  Map as MapLibre
} from "maplibre-gl"
import { useCallback, useEffect, useRef, useState } from "react"
import { MAP_ANIMATION_DURATION_MS } from "../../../../../../../packages/shared/src/map.ts"
import { circleOf } from "../../../places/circle.ts"
import { mapName } from "../history/entryText.ts"
import { FloatingCredits } from "./FloatingCredits.tsx"
import { MapControls } from "./MapControls.tsx"
import { MapCredits } from "./MapCredits.tsx"
import { useMapCredits } from "../../../hooks/useMapCredits.ts"
import { useMapLayer } from "../../../hooks/useMapLayer.ts"
import { useMapProblem } from "../../../hooks/useMapProblem.ts"
import { useSheetPan } from "../../../hooks/useSheetPan.ts"
import type { SheetPosition } from "../../ui/sheetPosition.ts"
import { NAME_SIZE, PICKED_NAME_SIZE } from "./dayLayers.ts"
import { DARK, paddingOver, styleOf, token, transformRequest } from "./mapSetup.ts"
import { MapUnavailable } from "./MapUnavailable.tsx"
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
  /** Opens the layers in Settings, for an admin. */
  onManageLayers?: () => void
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

/** Shows the circle of the marked place alone, fills its pin and enlarges its name. */
function mark(map: MapLibre, marked: string | null) {
  const area: FilterSpecification = ["all", ["==", ["geometry-type"], "Polygon"], ["==", ["get", "id"], marked]]
  for (const layer of ["place-area", "place-edge"]) map.setFilter(layer, area)
  const [card, primary] = [token("--color-card"), token("--color-primary")]
  const isMarked: ExpressionSpecification = ["==", ["get", "id"], marked]
  map.setPaintProperty("place-centre", "circle-color", ["case", isMarked, primary, card])
  map.setPaintProperty("place-centre", "circle-stroke-color", ["case", isMarked, card, primary])
  map.setLayoutProperty("place-name", "text-size", ["case", isMarked, PICKED_NAME_SIZE, NAME_SIZE])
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
    paint: { "circle-radius": 7, "circle-color": card, "circle-stroke-color": primary, "circle-stroke-width": 3 }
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
      "text-size": NAME_SIZE,
      "text-anchor": "top",
      "text-offset": [0, 0.8]
    },
    paint: { "text-color": text, "text-halo-color": card, "text-halo-width": 2 }
  })
}

type Shown = Pick<Props, "places" | "interactive" | "sheet">

function fit(map: MapLibre, { places, interactive, sheet }: Shown, animate: boolean) {
  if (!places.length) return
  const ring = places.flatMap(({ latitude, longitude, radius }) => circleOf(latitude, longitude, radius))
  const bounds = ring.reduce((box, point) => box.extend(point), new LngLatBounds(ring[0], ring[0]))
  map.fitBounds(bounds, {
    padding: interactive ? paddingOver(map, sheet) : 32,
    absolutePadding: true,
    // One place shows with the streets around it.
    maxZoom: interactive && places.length === 1 ? 15 : 17,
    animate,
    duration: MAP_ANIMATION_DURATION_MS
  })
}

/** Places with the circles within which a stay takes their names, fitted to show them all. */
export function PlaceMap({
  places,
  label,
  interactive = false,
  sheet,
  marked = null,
  onMark,
  onOpen,
  onManageLayers
}: Props) {
  const frame = useRef<HTMLElement>(null)
  const container = useRef<HTMLDivElement>(null)
  const map = useRef<MapLibre | null>(null)
  const [shownMap, setShownMap] = useState<MapLibre | null>(null)
  const [layer, pickLayer] = useMapLayer(map, interactive)
  const { credits, watch } = useMapCredits(layer)
  const { problem, watch: watchProblem, retry } = useMapProblem(map)
  const latest = useRef({ places, interactive, sheet, marked, onMark, onOpen, layer })
  latest.current = { places, interactive, sheet, marked, onMark, onOpen, layer }

  useEffect(() => {
    const created = new MapLibre({
      container: container.current!,
      style: styleOf(latest.current.layer),
      transformRequest,
      attributionControl: false,
      interactive,
      center: [0, 20],
      zoom: 1
    })
    map.current = created
    setShownMap(created)
    watch(created)
    watchProblem(created)
    fit(created, latest.current, false)
    created.on("style.load", () => {
      const { places, marked } = latest.current
      addLayers(created, places)
      if (interactive) mark(created, marked)
    })
    if (onOpen) {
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
    const theme = () => created.setStyle(styleOf(latest.current.layer), { diff: false })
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
    fit(current, latest.current, true)
  }, [shape])

  useEffect(() => {
    if (interactive && map.current!.getLayer("place-centre")) mark(map.current!, marked)
  }, [marked])

  const refit = useCallback(() => {
    if (!map.current) return
    map.current.resize()
    fit(map.current, latest.current, false)
  }, [])

  return (
    <figure ref={frame} className={interactive ? "place-map interactive" : "place-map"}>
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
          <MapUnavailable busy={problem === "retrying"} onRetry={() => retry(styleOf(layer))} />
        </div>
      )}
      {interactive && (
        <MapControls
          map={problem ? null : shownMap}
          frame={frame}
          onFullScreen={refit}
          layer={layer}
          onPick={pickLayer}
          onManage={onManageLayers}
        />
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
