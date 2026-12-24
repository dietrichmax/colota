/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { type GeoJSONSource, LngLatBounds, Map as MapLibre } from "maplibre-gl"
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react"
import type { MapLayer } from "../../../api.ts"
import { MAP_FLY_DURATION_MS } from "../../../../../../../packages/shared/src/map.ts"
import type { Entry, TripEntry } from "../../../history/timeline.ts"
import {
  addLayers,
  coordinatesOf,
  dotsOf,
  featuresOf,
  highlight,
  type LngLat,
  nameDrawnRings,
  positionOf
} from "./dayLayers.ts"
import { FullScreenButton } from "./FullScreenButton.tsx"
import { MapCredits } from "./MapCredits.tsx"
import { MapLayersMenu } from "./MapLayersMenu.tsx"
import { DARK, LAYERS, styleOf, transformRequest } from "./mapSetup.ts"
import { keepPicked, pickedLayer } from "./pickedLayer.ts"
import { useMapCredits } from "../../../hooks/useMapCredits.ts"
import { IconButton } from "../../ui/IconButton.tsx"
import { InfoIcon, MinusIcon, PlusIcon } from "../../ui/icons.tsx"
import "./DayMap.css"

const PADDING = { top: 48, right: 72, bottom: 48, left: 48 }
// Keeps the selected entry clear of the card that names it.
const SELECTED_PADDING = { ...PADDING, top: 112 }

// A click picks the nearest point this many pixels around it, since the dots are small.
const DOT_REACH = 8

function boundsOf(entries: Entry[], position: LngLat | null = null): LngLatBounds | null {
  const all = [...entries.flatMap(coordinatesOf), ...(position ? [position] : [])]
  if (!all.length) return null
  return all.reduce((bounds, point) => bounds.extend(point), new LngLatBounds(all[0], all[0]))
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
