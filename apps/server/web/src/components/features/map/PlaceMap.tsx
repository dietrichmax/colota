/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { FeatureCollection } from "geojson"
import { type ExpressionSpecification, type GeoJSONSource, LngLatBounds, Map as MapLibre } from "maplibre-gl"
import { useEffect, useRef } from "react"
import { MAP_ANIMATION_DURATION_MS } from "../../../../../../../packages/shared/src/map.ts"
import { circleOf } from "../../../places/circle.ts"
import { IconButton } from "../../ui/IconButton.tsx"
import { MinusIcon, PlusIcon } from "../../ui/icons.tsx"
import { mapName } from "../history/entryText.ts"
import { CREDITS, DARK, styleUrl, token } from "./mapSetup.ts"
import "./DayMap.css"
import "./PlaceMap.css"
import "./PlaceMapFrame.css"

/** A place to draw: its circle, its centre and, given a name, a label under it. */
type MapPlace = { id?: string; latitude: number; longitude: number; radius: number; name?: string }

type Props = {
  places: MapPlace[]
  label: string
  /** Lets the map be moved and zoomed; without it the map only shows. */
  interactive?: boolean
  selected?: string | null
  onSelect?: (id: string) => void
}

function featuresOf(places: MapPlace[], selected: string | null): FeatureCollection {
  return {
    type: "FeatureCollection",
    features: places.flatMap(({ id, latitude, longitude, radius, name }) => {
      const picked = id === selected
      const properties = { id, picked, opacity: selected === null || picked ? 1 : 0.35 }
      return [
        {
          type: "Feature" as const,
          properties,
          geometry: { type: "Polygon" as const, coordinates: [circleOf(latitude, longitude, radius)] }
        },
        {
          type: "Feature" as const,
          properties: { ...properties, name: name === undefined ? "" : mapName(name) },
          geometry: { type: "Point" as const, coordinates: [longitude, latitude] }
        }
      ]
    })
  }
}

function addLayers(map: MapLibre, places: MapPlace[], selected: string | null) {
  const [card, primary, text] = [token("--color-card"), token("--color-primary"), token("--color-text")]
  const picked: ExpressionSpecification = ["==", ["get", "picked"], true]
  const opacity: ExpressionSpecification = ["get", "opacity"]
  map.addSource("place", { type: "geojson", data: featuresOf(places, selected) })
  map.addLayer({
    id: "place-area",
    type: "fill",
    source: "place",
    filter: ["==", ["geometry-type"], "Polygon"],
    paint: { "fill-color": primary, "fill-opacity": ["case", picked, 0.24, ["*", 0.12, opacity]] }
  })
  map.addLayer({
    id: "place-edge",
    type: "line",
    source: "place",
    filter: ["==", ["geometry-type"], "Polygon"],
    paint: { "line-color": primary, "line-width": 2, "line-opacity": opacity, "line-dasharray": [3, 2] }
  })
  map.addLayer({
    id: "place-centre",
    type: "circle",
    source: "place",
    filter: ["==", ["geometry-type"], "Point"],
    layout: { "circle-sort-key": ["case", picked, 1, 0] },
    paint: {
      "circle-radius": ["case", picked, 9, 6],
      "circle-color": ["case", picked, primary, card],
      "circle-opacity": opacity,
      "circle-stroke-color": ["case", picked, card, primary],
      "circle-stroke-opacity": opacity,
      "circle-stroke-width": 3
    }
  })
  map.addLayer({
    id: "place-name",
    type: "symbol",
    source: "place",
    filter: ["==", ["geometry-type"], "Point"],
    layout: {
      "symbol-sort-key": ["case", picked, 0, 1],
      "text-field": ["get", "name"],
      // The tile host serves only Noto Sans glyphs.
      "text-font": ["Noto Sans Bold"],
      "text-size": 13,
      "text-anchor": "top",
      "text-offset": [0, 0.8]
    },
    paint: { "text-color": text, "text-opacity": opacity, "text-halo-color": card, "text-halo-width": 2 }
  })
}

function fit(map: MapLibre, places: MapPlace[], interactive: boolean, animate: boolean) {
  if (!places.length) return
  const ring = places.flatMap(({ latitude, longitude, radius }) => circleOf(latitude, longitude, radius))
  const bounds = ring.reduce((box, point) => box.extend(point), new LngLatBounds(ring[0], ring[0]))
  const padding = interactive ? { top: 32, right: 72, bottom: 32, left: 32 } : 32
  map.fitBounds(bounds, { padding, maxZoom: 17, animate, duration: MAP_ANIMATION_DURATION_MS })
}

const PICKABLE = ["place-name", "place-centre", "place-edge", "place-area"]

export function PlaceMap({ places, label, interactive = false, selected = null, onSelect }: Props) {
  const container = useRef<HTMLDivElement>(null)
  const map = useRef<MapLibre | null>(null)
  const picked = places.find((place) => place.id === selected)
  const active = picked?.id ?? null
  const latest = useRef({ places, active, onSelect })
  latest.current = { places, active, onSelect }
  const selectable = interactive && !!onSelect

  useEffect(() => {
    const first = latest.current.places[0]
    const created = new MapLibre({
      container: container.current!,
      style: styleUrl(),
      attributionControl: false,
      interactive,
      center: first ? [first.longitude, first.latitude] : [0, 0],
      zoom: 16
    })
    map.current = created
    created.on("style.load", () => addLayers(created, latest.current.places, latest.current.active))
    if (selectable) {
      created.on("click", (event) => {
        if (!created.getLayer("place-centre")) return
        const hits = created.queryRenderedFeatures(event.point, { layers: PICKABLE })
        const id = hits.find((hit) => typeof hit.properties.id === "string")?.properties.id
        if (id !== undefined && latest.current.places.some((place) => place.id === id)) latest.current.onSelect?.(id)
      })
      created.on("mouseenter", PICKABLE, () => (created.getCanvas().style.cursor = "pointer"))
      created.on("mouseleave", PICKABLE, () => (created.getCanvas().style.cursor = ""))
    }
    const theme = () => created.setStyle(styleUrl(), { diff: false })
    DARK.addEventListener("change", theme)
    return () => {
      DARK.removeEventListener("change", theme)
      created.remove()
      map.current = null
    }
  }, [interactive, selectable])

  const shape = JSON.stringify(places)
  const fitted = useRef<MapLibre | null>(null)
  useEffect(() => {
    const current = map.current!
    current.getSource<GeoJSONSource>("place")?.setData(featuresOf(places, active))
    fit(current, picked ? [picked] : places, interactive, fitted.current === current)
    fitted.current = current
  }, [shape, active, interactive, selectable])

  return (
    <figure className="place-map">
      <div ref={container} className="place-map-canvas" role={interactive ? "region" : "img"} aria-label={label} />
      {interactive && (
        <div className="day-map-controls">
          <div className="day-map-zoom">
            <IconButton label="Zoom in" onClick={() => map.current!.zoomIn()}>
              <PlusIcon />
            </IconButton>
            <IconButton label="Zoom out" onClick={() => map.current!.zoomOut()}>
              <MinusIcon />
            </IconButton>
          </div>
        </div>
      )}
      <figcaption>
        {CREDITS.map(({ url, label }) => (
          <a key={url} href={url} target="_blank" rel="noreferrer">
            {label}
          </a>
        ))}
      </figcaption>
    </figure>
  )
}
