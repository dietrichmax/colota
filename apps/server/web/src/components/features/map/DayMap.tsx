/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import {
  type ExpressionSpecification,
  type FilterSpecification,
  type GeoJSONSource,
  LngLatBounds,
  Map as MapLibre
} from "maplibre-gl"
import type { FeatureCollection } from "geojson"
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react"
import type { MapLayer } from "../../../api.ts"
import { MAP_FLY_DURATION_MS } from "../../../../../../../packages/shared/src/map.ts"
import { type Entry, RANGE_COLOR, tripColor, type TripEntry } from "../../../history/timeline.ts"
import { mapName } from "../history/entryText.ts"
import { FullScreenButton } from "./FullScreenButton.tsx"
import { MapCredits } from "./MapCredits.tsx"
import { MapLayersMenu } from "./MapLayersMenu.tsx"
import { DARK, LAYERS, styleOf, token, transformRequest } from "./mapSetup.ts"
import { keepPicked, pickedLayer } from "./pickedLayer.ts"
import { useMapCredits } from "../../../hooks/useMapCredits.ts"
import { IconButton } from "../../ui/IconButton.tsx"
import { InfoIcon, MinusIcon, PlusIcon } from "../../ui/icons.tsx"
import "./DayMap.css"

const PADDING = { top: 48, right: 72, bottom: 48, left: 48 }
// Where stays collide, the picked ones win, then the lower place number.
const PLACE_FIRST: ExpressionSpecification = ["get", "place"]
// Keeps the selected entry clear of the card that names it.
const SELECTED_PADDING = { ...PADDING, top: 112 }

// By the stay's start and not its index, so a filter left from the day before names nothing on the next.
const namesOf = (starts: number[]): FilterSpecification => ["in", ["get", "start"], ["literal", starts]]

const coordinatesOf = (entry: Entry): [number, number][] =>
  entry.kind === "trip"
    ? entry.trip.locations.map((point) => [point.longitude, point.latitude])
    : [[entry.longitude, entry.latitude]]

function featuresOf(entries: Entry[], oneColor: boolean): FeatureCollection {
  return {
    type: "FeatureCollection",
    features: entries.map((entry, i) => ({
      type: "Feature",
      properties: {
        entry: i,
        color: entry.kind === "trip" ? (oneColor ? RANGE_COLOR : tripColor(entry.trip)) : null,
        place: entry.kind === "stay" ? entry.place : null,
        start: entry.kind === "stay" ? entry.start : null,
        name: entry.kind === "stay" && entry.name !== null ? mapName(entry.name) : null
      },
      geometry:
        entry.kind === "trip"
          ? { type: "LineString", coordinates: coordinatesOf(entry) }
          : { type: "Point", coordinates: coordinatesOf(entry)[0] }
    }))
  }
}

type LngLat = [number, number]

// A click picks the nearest point this many pixels around it, since the dots are small.
const DOT_REACH = 8
// Street level: further out a trip's points would cover its line.
const DOTS_MIN_ZOOM = 14

const dotsOf = (dots: TripEntry | null): FeatureCollection => ({
  type: "FeatureCollection",
  features: dots
    ? coordinatesOf(dots).map((coordinates) => ({
        type: "Feature",
        properties: { color: tripColor(dots.trip) },
        geometry: { type: "Point", coordinates }
      }))
    : []
})

const positionOf = (position: LngLat | null): FeatureCollection => ({
  type: "FeatureCollection",
  features: position ? [{ type: "Feature", properties: {}, geometry: { type: "Point", coordinates: position } }] : []
})

function boundsOf(entries: Entry[], position: LngLat | null = null): LngLatBounds | null {
  const all = [...entries.flatMap(coordinatesOf), ...(position ? [position] : [])]
  if (!all.length) return null
  return all.reduce((bounds, point) => bounds.extend(point), new LngLatBounds(all[0], all[0]))
}

/** Adds the day's layers; a new style drops them, so this runs after every style load, also to follow the theme. */
function addLayers(map: MapLibre) {
  const [card, primary, text] = [token("--color-card"), token("--color-primary"), token("--color-text")]
  map.addSource("day", { type: "geojson", data: featuresOf([], false) })
  const trips: FilterSpecification = ["==", ["geometry-type"], "LineString"]
  map.addLayer({
    id: "trip-casing",
    type: "line",
    source: "day",
    filter: trips,
    layout: { "line-cap": "round", "line-join": "round" },
    paint: { "line-color": card, "line-width": 8 }
  })
  map.addLayer({
    id: "trip-line",
    type: "line",
    source: "day",
    filter: trips,
    layout: { "line-cap": "round", "line-join": "round" },
    paint: { "line-color": ["get", "color"], "line-width": 5 }
  })
  map.addSource("dots", { type: "geojson", data: dotsOf(null) })
  map.addLayer({
    id: "dots",
    type: "circle",
    source: "dots",
    minzoom: DOTS_MIN_ZOOM,
    paint: {
      "circle-radius": 4,
      "circle-color": ["get", "color"],
      "circle-opacity": 0.4,
      "circle-stroke-color": ["get", "color"],
      "circle-stroke-width": 1.5
    }
  })
  // Under the rings, so a ring is placed first and a name that would cover one hides.
  map.addLayer({
    id: "stay-name",
    type: "symbol",
    source: "day",
    filter: namesOf([]),
    layout: {
      "text-field": ["get", "name"],
      "text-font": ["Noto Sans Bold"],
      "text-size": 13,
      "text-anchor": "top",
      "text-offset": [0, 1.4],
      "symbol-sort-key": PLACE_FIRST
    },
    paint: { "text-color": text, "text-halo-color": card, "text-halo-width": 2 }
  })
  map.addImage("stay-ring", ring(card, primary), { pixelRatio: devicePixelRatio })
  // A symbol and not a circle, so a stay that would cover another hides until the map zooms in.
  map.addLayer({
    id: "stay",
    type: "symbol",
    source: "day",
    filter: ["==", ["geometry-type"], "Point"],
    layout: {
      "icon-image": "stay-ring",
      "text-field": ["to-string", ["get", "place"]],
      "text-font": ["Noto Sans Bold"],
      "text-size": 13,
      "symbol-sort-key": PLACE_FIRST
    },
    paint: { "text-color": text }
  })
  map.addSource("position", { type: "geojson", data: positionOf(null) })
  map.addLayer({
    id: "position",
    type: "circle",
    source: "position",
    paint: { "circle-radius": 8, "circle-color": primary, "circle-stroke-color": card, "circle-stroke-width": 3 }
  })
}

/** The stay's ring: 12 px to the middle of a 3 px line. */
function ring(fill: string, line: string): ImageData {
  const size = Math.ceil(28 * devicePixelRatio)
  const canvas = document.createElement("canvas")
  canvas.width = canvas.height = size
  const context = canvas.getContext("2d")!
  context.scale(devicePixelRatio, devicePixelRatio)
  context.arc(14, 14, 12, 0, 2 * Math.PI)
  context.fillStyle = fill
  context.fill()
  context.lineWidth = 3
  context.strokeStyle = line
  context.stroke()
  return context.getImageData(0, 0, size, size)
}

/** A ring that collides hides, and its name with it, or the name would stand under the neighbour's ring. */
function nameDrawnRings(map: MapLibre) {
  const drawn = map.queryRenderedFeatures({ layers: ["stay"] }).map((ring) => ring.properties.start as number)
  const names = namesOf([...new Set(drawn)].sort((a, b) => a - b))
  if (JSON.stringify(map.getFilter("stay-name")) !== JSON.stringify(names)) map.setFilter("stay-name", names)
}

function highlight(map: MapLibre, selected: number[]) {
  const none = selected.length === 0
  const picked: ExpressionSpecification = ["in", ["get", "entry"], ["literal", selected]]
  const opacity: ExpressionSpecification | number = none ? 1 : ["case", picked, 1, 0.3]
  for (const layer of ["trip-casing", "trip-line"]) map.setPaintProperty(layer, "line-opacity", opacity)
  map.setPaintProperty("stay", "icon-opacity", opacity)
  map.setPaintProperty("stay", "text-opacity", opacity)
  map.setPaintProperty("stay-name", "text-opacity", opacity)
  for (const layer of ["stay", "stay-name"])
    map.setLayoutProperty(layer, "symbol-sort-key", none ? PLACE_FIRST : ["case", picked, 0, PLACE_FIRST])
  map.setPaintProperty("trip-line", "line-width", none ? 5 : ["case", picked, 8, 5])
  map.setPaintProperty("trip-casing", "line-width", none ? 8 : ["case", picked, 11, 8])
}

/** Fits the map to the picked entries, or else to all of them. */
function fitTo(map: MapLibre, entries: Entry[], selected: number[], animate: boolean) {
  const picked = selected.flatMap((index) => entries[index] ?? [])
  const bounds = boundsOf(picked.length ? picked : entries)
  if (bounds) {
    const padding = picked.length ? SELECTED_PADDING : PADDING
    map.fitBounds(bounds, { padding, maxZoom: 16, animate, duration: MAP_FLY_DURATION_MS })
  }
}

type Props = {
  entries: Entry[]
  /** The entries to bring forward and zoom to; the rest dim. */
  selected: number[]
  /** Names the selection over the map's top left corner. */
  children?: ReactNode
  /** Draws every trip in one colour, for a range whose entries come from many days. */
  oneColor?: boolean
  label: string
  onSelect: (entry: number | null) => void
  /** A point drawn over the track: a live link's last one, or the one the trip's speed chart points at. */
  position?: LngLat | null
  /** Fits the map only the first time it has something to show, so a viewer's own pan stays while points come in or the position moves. */
  fitOnce?: boolean
  /** A trip whose points are drawn as dots; while `onDot` is there, a click on a dot or the line picks the nearest one by its index. */
  dots?: TripEntry | null
  onDot?: (index: number) => void
  /** Opens the layers in Settings, for an admin. */
  onManageLayers?: () => void
}

export function DayMap({
  entries,
  selected,
  children,
  oneColor = false,
  label,
  onSelect,
  position = null,
  fitOnce = false,
  dots = null,
  onDot,
  onManageLayers
}: Props) {
  const frame = useRef<HTMLElement>(null)
  const container = useRef<HTMLDivElement>(null)
  const map = useRef<MapLibre | null>(null)
  const [creditsOpen, setCreditsOpen] = useState(false)
  const [layer, setLayer] = useState(() => pickedLayer(LAYERS))
  const { credits, watch } = useMapCredits(layer)
  const fitted = useRef(false)
  const latest = useRef({ entries, selected, oneColor, onSelect, position, dots, onDot, layer })
  latest.current = { entries, selected, oneColor, onSelect, position, dots, onDot, layer }

  useEffect(() => {
    const created = new MapLibre({
      container: container.current!,
      style: styleOf(latest.current.layer),
      transformRequest,
      attributionControl: false,
      center: [0, 20],
      zoom: 1
    })
    map.current = created
    watch(created)
    created.on("style.load", () => {
      addLayers(created)
      const { entries, selected, oneColor, position, dots } = latest.current
      ;(created.getSource("day") as GeoJSONSource).setData(featuresOf(entries, oneColor))
      ;(created.getSource("position") as GeoJSONSource).setData(positionOf(position))
      ;(created.getSource("dots") as GeoJSONSource).setData(dotsOf(dots))
      highlight(created, selected)
    })
    created.on("idle", () => nameDrawnRings(created))
    created.on("click", (event) => {
      const { dots, onDot } = latest.current
      if (onDot && dots) {
        const { x, y } = event.point
        const near = created.queryRenderedFeatures(
          [
            [x - DOT_REACH, y - DOT_REACH],
            [x + DOT_REACH, y + DOT_REACH]
          ],
          { layers: ["dots", "trip-line"] }
        )
        if (near.length) {
          const points = coordinatesOf(dots)
          const away = (i: number) => created.project(points[i]).dist(event.point)
          onDot(points.reduce((best, _, i) => (away(i) < away(best) ? i : best), 0))
          return
        }
      }
      const [hit] = created.queryRenderedFeatures(event.point, { layers: ["stay", "stay-name", "trip-line"] })
      const entry = hit?.properties.entry as number | undefined
      // Right after a day change the map can still show the old day's features.
      latest.current.onSelect(entry !== undefined && entry < latest.current.entries.length ? entry : null)
    })
    // One pair for all three, or moving from a name onto its ring would leave the ring with the default cursor.
    const pickable = ["stay", "stay-name", "trip-line"]
    created.on("mouseenter", pickable, () => (created.getCanvas().style.cursor = "pointer"))
    created.on("mouseleave", pickable, () => (created.getCanvas().style.cursor = ""))
    const theme = () => created.setStyle(styleOf(latest.current.layer), { diff: false })
    DARK.addEventListener("change", theme)
    return () => {
      DARK.removeEventListener("change", theme)
      created.remove()
      map.current = null
    }
  }, [])

  const [longitude, latitude] = position ?? []
  useEffect(() => {
    const current = map.current!
    ;(current.getSource("day") as GeoJSONSource | undefined)?.setData(featuresOf(entries, oneColor))
    const bounds = boundsOf(entries, position)
    if (!bounds || (fitOnce && fitted.current)) return
    // A named place changes the entries but not the pick, so the map stays on it.
    if (selected.length) fitTo(current, entries, selected, false)
    else current.fitBounds(bounds, { padding: PADDING, maxZoom: 16, animate: false })
    fitted.current = true
  }, [entries, oneColor])

  useEffect(() => {
    ;(map.current!.getSource("position") as GeoJSONSource | undefined)?.setData(positionOf(position))
  }, [longitude, latitude])

  useEffect(() => {
    ;(map.current!.getSource("dots") as GeoJSONSource | undefined)?.setData(dotsOf(dots))
  }, [dots])

  const selectedKey = selected.join()
  useEffect(() => {
    const current = map.current!
    if (current.getLayer("stay")) highlight(current, selected)
    fitTo(current, entries, selected, true)
  }, [selectedKey])

  const refit = useCallback(() => {
    const current = map.current
    if (!current) return
    const { entries, selected } = latest.current
    current.resize()
    fitTo(current, entries, selected, false)
  }, [])

  function pickLayer(picked: MapLayer | null) {
    if (picked?.id === layer?.id) return
    setLayer(picked)
    keepPicked(picked)
    map.current!.setStyle(styleOf(picked), { diff: false })
  }

  return (
    <section ref={frame} className="day-map" aria-label={label}>
      <div ref={container} className="day-map-canvas" />
      <div className="day-map-controls">
        <MapLayersMenu layer={layer} onPick={pickLayer} onManage={onManageLayers} />
        {entries.length > 0 && <FullScreenButton target={frame} onChange={refit} />}
        <div className="day-map-zoom">
          <IconButton label="Zoom in" onClick={() => map.current!.zoomIn()}>
            <PlusIcon />
          </IconButton>
          <IconButton label="Zoom out" onClick={() => map.current!.zoomOut()}>
            <MinusIcon />
          </IconButton>
        </div>
      </div>
      {credits.length > 0 && (
        <div className={creditsOpen ? "day-map-credits open" : "day-map-credits"}>
          <p id="day-map-credits">
            <MapCredits credits={credits} />
          </p>
          <IconButton
            label="Map credits"
            aria-expanded={creditsOpen}
            aria-controls="day-map-credits"
            onClick={() => setCreditsOpen(!creditsOpen)}
          >
            <InfoIcon />
          </IconButton>
        </div>
      )}
      {children}
    </section>
  )
}
