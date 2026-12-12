/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { FeatureCollection } from "geojson"
import { type GeoJSONSource, LngLatBounds, Map as MapLibre } from "maplibre-gl"
import { useEffect, useRef } from "react"
import { circleOf } from "../../../places/circle.ts"
import { CREDITS, DARK, styleUrl, token } from "./mapSetup.ts"
import "./PlaceMap.css"

type Props = { latitude: number; longitude: number; radius: number; label: string }

function featuresOf({ latitude, longitude, radius }: Omit<Props, "label">): FeatureCollection {
  return {
    type: "FeatureCollection",
    features: [
      {
        type: "Feature",
        properties: {},
        geometry: { type: "Polygon", coordinates: [circleOf(latitude, longitude, radius)] }
      },
      { type: "Feature", properties: {}, geometry: { type: "Point", coordinates: [longitude, latitude] } }
    ]
  }
}

function addLayers(map: MapLibre, place: Omit<Props, "label">) {
  const [card, primary] = [token("--color-card"), token("--color-primary")]
  map.addSource("place", { type: "geojson", data: featuresOf(place) })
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
}

function fit(map: MapLibre, { latitude, longitude, radius }: Omit<Props, "label">, animate: boolean) {
  const ring = circleOf(latitude, longitude, radius)
  const bounds = ring.reduce((box, point) => box.extend(point), new LngLatBounds(ring[0], ring[0]))
  map.fitBounds(bounds, { padding: 24, animate })
}

/** One place and the circle within which a stay takes its name; it only shows, so it takes no input. */
export function PlaceMap({ latitude, longitude, radius, label }: Props) {
  const container = useRef<HTMLDivElement>(null)
  const map = useRef<MapLibre | null>(null)
  const latest = useRef({ latitude, longitude, radius })
  latest.current = { latitude, longitude, radius }

  useEffect(() => {
    const created = new MapLibre({
      container: container.current!,
      style: styleUrl(),
      attributionControl: false,
      interactive: false,
      center: [latest.current.longitude, latest.current.latitude],
      zoom: 16
    })
    map.current = created
    fit(created, latest.current, false)
    created.on("style.load", () => addLayers(created, latest.current))
    const theme = () => created.setStyle(styleUrl())
    DARK.addEventListener("change", theme)
    return () => {
      DARK.removeEventListener("change", theme)
      created.remove()
      map.current = null
    }
  }, [])

  useEffect(() => {
    const current = map.current!
    ;(current.getSource("place") as GeoJSONSource | undefined)?.setData(featuresOf({ latitude, longitude, radius }))
    fit(current, { latitude, longitude, radius }, true)
  }, [latitude, longitude, radius])

  return (
    <figure className="place-map">
      <div ref={container} className="place-map-canvas" role="img" aria-label={label} />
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
