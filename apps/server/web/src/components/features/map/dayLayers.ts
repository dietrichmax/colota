/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { FeatureCollection } from "geojson"
import type { ExpressionSpecification, FilterSpecification, Map as MapLibre } from "maplibre-gl"
import { type Entry, RANGE_COLOR, tripColor, type TripEntry } from "../../../history/timeline.ts"
import { mapName } from "../history/entryText.ts"
import { token } from "./mapSetup.ts"

export type LngLat = [number, number]

// Where stays collide, the picked ones win, then the lower place number.
const PLACE_FIRST: ExpressionSpecification = ["get", "place"]
// Street level: further out a trip's points would cover its line.
const DOTS_MIN_ZOOM = 14

const NOTHING: FilterSpecification = ["literal", false]

// By the stay's start and not its index, so a filter left from the day before names nothing on the next.
const namesOf = (starts: number[]): FilterSpecification => ["in", ["get", "start"], ["literal", starts]]

export const coordinatesOf = (entry: Entry): LngLat[] =>
  entry.kind === "trip"
    ? entry.trip.locations.map((point) => [point.longitude, point.latitude])
    : [[entry.longitude, entry.latitude]]

export function featuresOf(entries: Entry[], oneColor: boolean): FeatureCollection {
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

export const dotsOf = (dots: TripEntry | null): FeatureCollection => ({
  type: "FeatureCollection",
  features: dots
    ? coordinatesOf(dots).map((coordinates) => ({
        type: "Feature",
        properties: { color: tripColor(dots.trip) },
        geometry: { type: "Point", coordinates }
      }))
    : []
})

export const positionOf = (position: LngLat | null): FeatureCollection => ({
  type: "FeatureCollection",
  features: position ? [{ type: "Feature", properties: {}, geometry: { type: "Point", coordinates: position } }] : []
})

/** Adds the day's layers; a new style drops them, so this runs after every style load, also to follow the theme. */
export function addLayers(map: MapLibre) {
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
  map.addLayer({
    id: "stay-halo",
    type: "circle",
    source: "day",
    filter: NOTHING,
    paint: { "circle-radius": 24, "circle-color": primary, "circle-opacity": 0.2 }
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
export function nameDrawnRings(map: MapLibre) {
  const drawn = map.queryRenderedFeatures({ layers: ["stay"] }).map((ring) => ring.properties.start as number)
  const names = namesOf([...new Set(drawn)].sort((a, b) => a - b))
  if (JSON.stringify(map.getFilter("stay-name")) !== JSON.stringify(names)) map.setFilter("stay-name", names)
}

const isOneOf = (entries: number[]): ExpressionSpecification => ["in", ["get", "entry"], ["literal", entries]]

/** The stays a single picked trip joins, which stay in sight with it. */
const endsOf = (entries: Entry[], selected: number[]) =>
  selected.length === 1 && entries[selected[0]]?.kind === "trip"
    ? [selected[0] - 1, selected[0] + 1].filter((i) => entries[i]?.kind === "stay")
    : []

/** Brings the picked entries forward and dims the rest; `joined` keeps the stays at a picked trip's ends with it. */
export function highlight(map: MapLibre, entries: Entry[], selected: number[], joined: boolean) {
  const none = selected.length === 0
  const picked = isOneOf(selected)
  const shown = isOneOf(joined ? [...selected, ...endsOf(entries, selected)] : selected)
  const opacity: ExpressionSpecification | number = none ? 1 : ["case", shown, 1, 0.3]
  const stay = selected.length === 1 && entries[selected[0]]?.kind === "stay"
  map.setFilter("stay-halo", stay ? ["all", ["==", ["geometry-type"], "Point"], picked] : NOTHING)
  for (const layer of ["trip-casing", "trip-line"]) map.setPaintProperty(layer, "line-opacity", opacity)
  map.setPaintProperty("stay", "icon-opacity", opacity)
  map.setPaintProperty("stay", "text-opacity", opacity)
  map.setPaintProperty("stay-name", "text-opacity", opacity)
  for (const layer of ["stay", "stay-name"])
    map.setLayoutProperty(layer, "symbol-sort-key", none ? PLACE_FIRST : ["case", shown, 0, PLACE_FIRST])
  map.setPaintProperty("trip-line", "line-width", none ? 5 : ["case", picked, 8, 5])
  map.setPaintProperty("trip-casing", "line-width", none ? 8 : ["case", picked, 11, 8])
}
