/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { FeatureCollection } from "geojson"
import type { ExpressionSpecification, FilterSpecification, GeoJSONSource, Map as MapLibre } from "maplibre-gl"
import { circleOf } from "../../../places/circle.ts"
import { mapName } from "../history/entryText.ts"
import { NAME_SIZE, PICKED_NAME_SIZE } from "./dayLayers.ts"
import { own } from "./ownName.ts"
import { token } from "./token.ts"

/** A place to draw: its circle, its centre and, given a name, a label under it. */
export type MapPlace = { id?: string; latitude: number; longitude: number; radius: number; name?: string }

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

const PLACE = own("place")
const AREA = own("place-area")
const EDGE = own("place-edge")
const CENTRE = own("place-centre")
const NAME = own("place-name")
/** The layers a place is pointed at and opened by. */
export const PINS = [CENTRE, NAME]

/** Shows the circle of the marked place alone, fills its pin and enlarges its name, once the style is there. */
export function mark(map: MapLibre, marked: string | null) {
  if (!map.getLayer(CENTRE)) return
  const area: FilterSpecification = ["all", ["==", ["geometry-type"], "Polygon"], ["==", ["get", "id"], marked]]
  for (const layer of [AREA, EDGE]) map.setFilter(layer, area)
  const [card, primary] = [token("--color-card"), token("--color-primary")]
  const isMarked: ExpressionSpecification = ["==", ["get", "id"], marked]
  map.setPaintProperty(CENTRE, "circle-color", ["case", isMarked, primary, card])
  map.setPaintProperty(CENTRE, "circle-stroke-color", ["case", isMarked, card, primary])
  map.setLayoutProperty(NAME, "text-size", ["case", isMarked, PICKED_NAME_SIZE, NAME_SIZE])
}

/** Adds the places' layers; a new style drops them, so this runs after every style load. */
export function addLayers(map: MapLibre, places: MapPlace[]) {
  // A style can name one font file per letter, which would tell its host every letter of the names drawn here.
  map.setFontFaces(null)
  const [card, primary, text] = [token("--color-card"), token("--color-primary"), token("--color-text")]
  map.addSource(PLACE, { type: "geojson", data: featuresOf(places) })
  map.addLayer({
    id: AREA,
    type: "fill",
    source: PLACE,
    filter: ["==", ["geometry-type"], "Polygon"],
    paint: { "fill-color": primary, "fill-opacity": 0.12 }
  })
  map.addLayer({
    id: EDGE,
    type: "line",
    source: PLACE,
    filter: ["==", ["geometry-type"], "Polygon"],
    paint: { "line-color": primary, "line-width": 2, "line-dasharray": [3, 2] }
  })
  map.addLayer({
    id: CENTRE,
    type: "circle",
    source: PLACE,
    filter: ["==", ["geometry-type"], "Point"],
    paint: { "circle-radius": 7, "circle-color": card, "circle-stroke-color": primary, "circle-stroke-width": 3 }
  })
  map.addLayer({
    id: NAME,
    type: "symbol",
    source: PLACE,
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

/** Shows other places, once the style is there. */
export function showPlaces(map: MapLibre, places: MapPlace[]) {
  ;(map.getSource(PLACE) as GeoJSONSource | undefined)?.setData(featuresOf(places))
}
