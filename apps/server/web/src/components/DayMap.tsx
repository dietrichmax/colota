/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import {
  type ExpressionSpecification,
  type FilterSpecification,
  type GeoJSONSource,
  LngLatBounds,
  Map as MapLibre,
  setTrustedTypesPolicy,
  setWorkerUrl
} from "maplibre-gl"
import type { FeatureCollection } from "geojson"
import "maplibre-gl/dist/maplibre-gl.css"
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url"
import { useEffect, useRef } from "react"
import { type Entry, type Timeline, tripColor } from "../history/timeline.ts"
import { mapPolicy } from "../trustedTypes.ts"
import "./DayMap.css"

setTrustedTypesPolicy(mapPolicy)
setWorkerUrl(workerUrl)

// The tiles load from here in the browser, so the Colota server never learns which areas are looked at. Copies of the
// app's MAP_STYLE_URL_* and FALLBACK_ATTRIBUTION_LINKS.
const STYLES = {
  light: "https://maps.mxd.codes/styles/bright/style.json",
  dark: "https://maps.mxd.codes/styles/dark/style.json"
}
const CREDITS = [
  { url: "https://www.openstreetmap.org/copyright", label: "© OpenStreetMap contributors" },
  { url: "https://openmaptiles.org", label: "© OpenMapTiles" },
  { url: "https://openfreemap.org", label: "OpenFreeMap" },
  { url: "https://maps.mxd.codes", label: "maps.mxd.codes" }
]
const DARK = matchMedia("(prefers-color-scheme: dark)")
const PADDING = 48

const coordinatesOf = (entry: Entry): [number, number][] =>
  entry.kind === "trip"
    ? entry.trip.locations.map((point) => [point.longitude, point.latitude])
    : [[entry.longitude, entry.latitude]]

function featuresOf(entries: Entry[]): FeatureCollection {
  return {
    type: "FeatureCollection",
    features: entries.map((entry, i) => ({
      type: "Feature",
      properties: { entry: i, color: entry.kind === "trip" ? tripColor(entry.trip) : null },
      geometry:
        entry.kind === "trip"
          ? { type: "LineString", coordinates: coordinatesOf(entry) }
          : { type: "Point", coordinates: coordinatesOf(entry)[0] }
    }))
  }
}

function boundsOf(entries: Entry[]): LngLatBounds | null {
  const all = entries.flatMap(coordinatesOf)
  if (!all.length) return null
  return all.reduce((bounds, point) => bounds.extend(point), new LngLatBounds(all[0], all[0]))
}

/** Adds the day's layers; a new style drops them, so this runs after every style load, also to follow the theme. */
function addLayers(map: MapLibre) {
  const token = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim()
  const [card, primary] = [token("--color-card"), token("--color-primary")]
  map.addSource("day", { type: "geojson", data: featuresOf([]) })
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
  map.addLayer({
    id: "stay",
    type: "circle",
    source: "day",
    filter: ["==", ["geometry-type"], "Point"],
    paint: { "circle-radius": 8, "circle-color": card, "circle-stroke-color": primary, "circle-stroke-width": 3 }
  })
}

function highlight(map: MapLibre, selected: number | null) {
  const picked: ExpressionSpecification = ["==", ["get", "entry"], selected ?? -1]
  const opacity: ExpressionSpecification | number = selected === null ? 1 : ["case", picked, 1, 0.3]
  for (const layer of ["trip-casing", "trip-line"]) map.setPaintProperty(layer, "line-opacity", opacity)
  map.setPaintProperty("stay", "circle-opacity", opacity)
  map.setPaintProperty("stay", "circle-stroke-opacity", opacity)
  map.setPaintProperty("trip-line", "line-width", selected === null ? 5 : ["case", picked, 8, 5])
  map.setPaintProperty("trip-casing", "line-width", selected === null ? 8 : ["case", picked, 11, 8])
}

type Props = { timeline: Timeline; selected: number | null; onSelect: (entry: number | null) => void }

export function DayMap({ timeline, selected, onSelect }: Props) {
  const container = useRef<HTMLDivElement>(null)
  const map = useRef<MapLibre | null>(null)
  const latest = useRef({ timeline, selected, onSelect })
  latest.current = { timeline, selected, onSelect }

  useEffect(() => {
    const created = new MapLibre({
      container: container.current!,
      style: DARK.matches ? STYLES.dark : STYLES.light,
      attributionControl: false,
      center: [0, 20],
      zoom: 1
    })
    map.current = created
    created.on("style.load", () => {
      addLayers(created)
      const { timeline, selected } = latest.current
      ;(created.getSource("day") as GeoJSONSource).setData(featuresOf(timeline.entries))
      highlight(created, selected)
    })
    created.on("click", (event) => {
      const [hit] = created.queryRenderedFeatures(event.point, { layers: ["stay", "trip-line"] })
      const entry = hit?.properties.entry as number | undefined
      // Right after a day change the map can still show the old day's features.
      latest.current.onSelect(entry !== undefined && entry < latest.current.timeline.entries.length ? entry : null)
    })
    for (const layer of ["stay", "trip-line"]) {
      created.on("mouseenter", layer, () => (created.getCanvas().style.cursor = "pointer"))
      created.on("mouseleave", layer, () => (created.getCanvas().style.cursor = ""))
    }
    const theme = () => created.setStyle(DARK.matches ? STYLES.dark : STYLES.light)
    DARK.addEventListener("change", theme)
    return () => {
      DARK.removeEventListener("change", theme)
      created.remove()
      map.current = null
    }
  }, [])

  useEffect(() => {
    const current = map.current!
    ;(current.getSource("day") as GeoJSONSource | undefined)?.setData(featuresOf(timeline.entries))
    const bounds = boundsOf(timeline.entries)
    if (bounds) current.fitBounds(bounds, { padding: PADDING, maxZoom: 16, animate: false })
  }, [timeline])

  useEffect(() => {
    const current = map.current!
    if (current.getLayer("stay")) highlight(current, selected)
    const picked = selected === null ? undefined : timeline.entries[selected]
    const bounds = boundsOf(picked ? [picked] : timeline.entries)
    if (bounds) current.fitBounds(bounds, { padding: PADDING, maxZoom: 16 })
  }, [selected])

  return (
    <section className="day-map" aria-label="Map of the day">
      <div ref={container} className="day-map-canvas" />
      <p className="day-map-credits">
        {CREDITS.map(({ url, label }) => (
          <a key={url} href={url} target="_blank" rel="noreferrer">
            {label}
          </a>
        ))}
      </p>
    </section>
  )
}
