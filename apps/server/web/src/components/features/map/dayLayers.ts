/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { FeatureCollection } from "geojson"
import type { ExpressionSpecification, FilterSpecification, GeoJSONSource, Map as MapLibre } from "maplibre-gl"
import { type Entry, RANGE_COLOR, tripColor, type TripEntry } from "../../../history/timeline.ts"
import { mapName, stayTitle } from "../history/entryText.ts"
import { own } from "./ownName.ts"
import { token } from "./token.ts"

export type LngLat = [number, number]

// Where stays collide, the picked ones win, then the ones with a name, then the lower place number.
const PLACE_FIRST: ExpressionSpecification = ["coalesce", ["get", "place"], 0]
export const NAME_SIZE = 13
export const PICKED_NAME_SIZE = 15
// Under the ring, and under the circle around a picked stay, in ems of the name's own size.
const NAME_OFFSET: [number, number] = [0, 1]
const PICKED_NAME_OFFSET: [number, number] = [0, 1.8]
// Street level: further out a trip's points would cover its line.
const DOTS_MIN_ZOOM = 14

const DAY = own("day")
const POSITION = own("position")
export const DOTS = own("dots")
const TRIP_CASING = own("trip-casing")
export const TRIP_LINE = own("trip-line")
const STAY_HALO = own("stay-halo")
export const STAY_NAME = own("stay-name")
export const STAY = own("stay")
const STAY_RING = own("stay-ring")
const STAY_DOT = own("stay-dot")

const NOTHING: ExpressionSpecification = ["literal", false]
const STAYS: FilterSpecification = ["==", ["geometry-type"], "Point"]
const TRIP_COLOR: ExpressionSpecification = ["to-color", ["get", "color"]]

export const coordinatesOf = (entry: Entry): LngLat[] =>
  entry.kind === "trip"
    ? entry.trip.locations.map((point) => [point.longitude, point.latitude])
    : [[entry.longitude, entry.latitude]]

/** A day's stays each have their title; over a range only the named ones, or "Place 12" would fill the map. */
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
        name: entry.kind === "stay" && (entry.name !== null || !oneColor) ? mapName(stayTitle(entry)) : null
      },
      geometry:
        entry.kind === "trip"
          ? { type: "LineString", coordinates: coordinatesOf(entry) }
          : { type: "Point", coordinates: coordinatesOf(entry)[0] }
    }))
  }
}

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

/** Adds the day's layers; a new style drops them, so this runs after every style load, also to follow the theme. */
export function addLayers(map: MapLibre) {
  // A style can name one font file per letter, which would tell its host every letter of the names drawn here.
  map.setFontFaces(null)
  const [card, primary, text] = [token("--color-card"), token("--color-primary"), token("--color-text")]
  map.addSource(DAY, { type: "geojson", data: featuresOf([], false) })
  const trips: FilterSpecification = ["==", ["geometry-type"], "LineString"]
  map.addLayer({
    id: TRIP_CASING,
    type: "line",
    source: DAY,
    filter: trips,
    layout: { "line-cap": "round", "line-join": "round" },
    paint: { "line-color": card, "line-width": 8 }
  })
  map.addLayer({
    id: TRIP_LINE,
    type: "line",
    source: DAY,
    filter: trips,
    layout: { "line-cap": "round", "line-join": "round" },
    paint: { "line-color": TRIP_COLOR, "line-width": 5 }
  })
  map.addSource(DOTS, { type: "geojson", data: dotsOf(null) })
  map.addLayer({
    id: DOTS,
    type: "circle",
    source: DOTS,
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
    id: STAY_HALO,
    type: "circle",
    source: DAY,
    filter: NOTHING,
    paint: { "circle-radius": 24, "circle-color": primary, "circle-opacity": 0.2 }
  })
  // Under the rings, so a ring is placed first and a name that would cover one hides.
  map.addLayer({
    id: STAY_NAME,
    type: "symbol",
    source: DAY,
    filter: STAYS,
    layout: {
      "text-field": ["get", "name"],
      "text-font": ["Noto Sans Bold"],
      "text-size": NAME_SIZE,
      "text-anchor": "top",
      "text-offset": NAME_OFFSET,
      // Any more and its own ring would hide it.
      "text-padding": 0,
      "symbol-sort-key": PLACE_FIRST
    },
    paint: { "text-color": text, "text-halo-color": card, "text-halo-width": 2 }
  })
  map.addImage(STAY_RING, mark(card, primary), { pixelRatio: devicePixelRatio })
  map.addImage(STAY_DOT, mark(primary, card), { pixelRatio: devicePixelRatio })
  // A symbol and not a circle, so a stay that would cover another hides until the map zooms in.
  map.addLayer({
    id: STAY,
    type: "symbol",
    source: DAY,
    filter: STAYS,
    layout: {
      "icon-image": STAY_RING,
      "symbol-sort-key": PLACE_FIRST
    }
  })
  map.addSource(POSITION, { type: "geojson", data: positionOf(null) })
  map.addLayer({
    id: POSITION,
    type: "circle",
    source: POSITION,
    paint: { "circle-radius": 8, "circle-color": primary, "circle-stroke-color": card, "circle-stroke-width": 3 }
  })
}

/** A stay's mark, 20 px across with a 3 px line. */
function mark(fill: string, line: string): ImageData {
  const size = Math.ceil(20 * devicePixelRatio)
  const canvas = document.createElement("canvas")
  canvas.width = canvas.height = size
  const context = canvas.getContext("2d")!
  context.scale(devicePixelRatio, devicePixelRatio)
  context.arc(10, 10, 8.5, 0, 2 * Math.PI)
  context.fillStyle = fill
  context.fill()
  context.lineWidth = 3
  context.strokeStyle = line
  context.stroke()
  return context.getImageData(0, 0, size, size)
}

/** Shows other entries, at first with every name, so none waits for the map to settle. */
export function showEntries(map: MapLibre, entries: Entry[], oneColor: boolean) {
  const source = map.getSource(DAY) as GeoJSONSource | undefined
  if (!source) return
  source.setData(featuresOf(entries, oneColor))
  map.setFilter(STAY_NAME, STAYS)
}

export const showPosition = (map: MapLibre, position: LngLat | null) =>
  (map.getSource(POSITION) as GeoJSONSource | undefined)?.setData(positionOf(position))

export const showDots = (map: MapLibre, dots: TripEntry | null) =>
  (map.getSource(DOTS) as GeoJSONSource | undefined)?.setData(dotsOf(dots))

/** A ring that collides hides, and its name with it, or the name would stand under the neighbour's ring. */
export function nameDrawnRings(map: MapLibre) {
  const drawn = map.queryRenderedFeatures({ layers: [STAY] }).map((ring) => ring.properties.start as number)
  const starts = [...new Set(drawn)].sort((a, b) => a - b)
  const names: FilterSpecification = ["in", ["get", "start"], ["literal", starts]]
  if (JSON.stringify(map.getFilter(STAY_NAME)) !== JSON.stringify(names)) map.setFilter(STAY_NAME, names)
}

const isOneOf = (entries: number[]): ExpressionSpecification => ["in", ["get", "entry"], ["literal", entries]]

/** The stays a single picked trip joins, which stay in sight with it. */
const endsOf = (entries: Entry[], selected: number[]) =>
  selected.length === 1 && entries[selected[0]]?.kind === "trip"
    ? [selected[0] - 1, selected[0] + 1].filter((i) => entries[i]?.kind === "stay")
    : []

/** Brings the picked entries forward and fades the rest; `joined` keeps the stays at a picked trip's ends with it. */
export function highlight(map: MapLibre, entries: Entry[], selected: number[], joined: boolean) {
  const none = selected.length === 0
  const picked = isOneOf(selected)
  const shown = isOneOf(joined ? [...selected, ...endsOf(entries, selected)] : selected)
  // Mixed with the map's ground, since a see-through line would show a dot wherever the phone stood still.
  const faded: ExpressionSpecification = ["interpolate", ["linear"], 0.4, 0, token("--color-card"), 1, TRIP_COLOR]
  map.setPaintProperty(TRIP_LINE, "line-color", none ? TRIP_COLOR : ["case", picked, TRIP_COLOR, faded])
  map.setPaintProperty(TRIP_LINE, "line-width", none ? 5 : ["case", picked, 5, 3])
  map.setPaintProperty(TRIP_CASING, "line-opacity", none ? 1 : ["case", picked, 1, 0])
  for (const layer of [TRIP_CASING, TRIP_LINE])
    map.setLayoutProperty(layer, "line-sort-key", none ? 0 : ["case", picked, 1, 0])

  const opacity: ExpressionSpecification | number = none ? 1 : ["case", shown, 1, 0.6]
  map.setPaintProperty(STAY, "icon-opacity", opacity)
  map.setPaintProperty(STAY_NAME, "text-opacity", opacity)
  for (const layer of [STAY, STAY_NAME])
    map.setLayoutProperty(layer, "symbol-sort-key", none ? PLACE_FIRST : ["case", shown, -1, PLACE_FIRST])

  const dot = selected.length === 1 && entries[selected[0]]?.kind === "stay" ? picked : NOTHING
  map.setFilter(STAY_HALO, dot)
  map.setLayoutProperty(STAY, "icon-image", ["case", dot, STAY_DOT, STAY_RING])
  map.setLayoutProperty(STAY_NAME, "text-size", ["case", dot, PICKED_NAME_SIZE, NAME_SIZE])
  const offset: ExpressionSpecification = ["case", dot, ["literal", PICKED_NAME_OFFSET], ["literal", NAME_OFFSET]]
  map.setLayoutProperty(STAY_NAME, "text-offset", offset)
}
