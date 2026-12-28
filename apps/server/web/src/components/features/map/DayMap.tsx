/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { type GeoJSONSource, LngLatBounds, type MapMouseEvent, Map as MapLibre, type Offset, Popup } from "maplibre-gl"
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react"
import { createPortal } from "react-dom"
import type { MapLayer } from "../../../api.ts"
import { MAP_FLY_DURATION_MS } from "../../../../../../../packages/shared/src/map.ts"
import type { Entry, TripEntry } from "../../../history/timeline.ts"
import {
  addLayers,
  coordinatesOf,
  dotsOf,
  highlight,
  type LngLat,
  nameDrawnRings,
  positionOf,
  showEntries
} from "./dayLayers.ts"
import { CompassButton } from "./CompassButton.tsx"
import { FullScreenButton } from "./FullScreenButton.tsx"
import { MapCredits } from "./MapCredits.tsx"
import { MapLayersMenu } from "./MapLayersMenu.tsx"
import { MapUnavailable } from "./MapUnavailable.tsx"
import { DARK, LAYERS, MAP_PADDING, PHONE, styleOf, transformRequest } from "./mapSetup.ts"
import { keepPicked, pickedLayer } from "./pickedLayer.ts"
import { useMapCredits } from "../../../hooks/useMapCredits.ts"
import { useMapProblem } from "../../../hooks/useMapProblem.ts"
import { IconButton } from "../../ui/IconButton.tsx"
import { InfoIcon } from "../../ui/icons.tsx"
import { ZoomButtons } from "./ZoomButtons.tsx"
import "./DayMap.css"

// Keeps the selected entry clear of the card at the bottom that names it on a phone.
const CARD_PADDING = { ...MAP_PADDING, bottom: 200 }

// A click picks what is this many pixels around it, since the dots and lines are thin.
const REACH = 8

// Beside a trip its label leaves the line in sight; this near an edge MapLibre finds the side with room.
const LABEL_ROOM = { width: 272, height: 80 }

// Clear of the circle around a picked stay, and under it also of its name.
const STAY_OFFSET: Offset = {
  center: [0, 0],
  bottom: [0, -32],
  "bottom-left": [0, -32],
  "bottom-right": [0, -32],
  top: [0, 52],
  "top-left": [0, 52],
  "top-right": [0, 52],
  left: [32, 0],
  right: [-32, 0]
}

/** Where the map was clicked to pick an entry. */
type Spot = { at: LngLat; anchor?: "right"; offset: Offset }

function boundsOf(entries: Entry[], position: LngLat | null): LngLatBounds | null {
  const all = [...entries.flatMap(coordinatesOf), ...(position ? [position] : [])]
  if (!all.length) return null
  return all.reduce((bounds, point) => bounds.extend(point), new LngLatBounds(all[0], all[0]))
}

/** Fits the map to the picked entries, or else to all of them and the position. */
function fitTo(map: MapLibre, entries: Entry[], selected: number[], position: LngLat | null, animate: boolean) {
  const picked = selected.flatMap((index) => entries[index] ?? [])
  const bounds = picked.length ? boundsOf(picked, null) : boundsOf(entries, position)
  if (bounds) {
    const padding = picked.length && PHONE.matches ? CARD_PADDING : MAP_PADDING
    map.fitBounds(bounds, { padding, maxZoom: 16, animate, duration: MAP_FLY_DURATION_MS })
  }
}

function spotOf(map: MapLibre, entry: Entry, { point, lngLat }: MapMouseEvent): Spot {
  if (entry.kind === "stay") return { at: coordinatesOf(entry)[0], offset: STAY_OFFSET }
  const { width, height } = LABEL_ROOM
  const room = point.x > width && point.y > height && point.y < map.getContainer().clientHeight - height
  return { at: [lngLat.lng, lngLat.lat], anchor: room ? "right" : undefined, offset: 16 }
}

type Props = {
  entries: Entry[]
  /** The entries to bring forward; the rest dim. The map zooms to them unless a click on it picked them. */
  selected: number[]
  /** Names the selection at the spot that was clicked, except on a phone, where a card in `children` does. */
  spotLabel?: ReactNode
  children?: ReactNode
  /** Draws every trip in one colour and names only named stays, for a range whose entries come from many days. */
  oneColor?: boolean
  label: string
  /** What still works while the map can't load. */
  unavailableText?: string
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
  spotLabel,
  children,
  oneColor = false,
  label,
  unavailableText,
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
  const [shownMap, setShownMap] = useState<MapLibre | null>(null)
  const [creditsOpen, setCreditsOpen] = useState(false)
  const [layer, setLayer] = useState(() => pickedLayer(LAYERS))
  const { credits, watch } = useMapCredits(layer)
  const { problem, watch: watchProblem, retry } = useMapProblem(map)
  const fitted = useRef(false)
  const [spot, setSpot] = useState<Spot | null>(null)
  const [spotBox] = useState(() => document.createElement("div"))
  // The entry the last click on the map picked, null for an empty spot, until the selection follows.
  const clicked = useRef<number | null>(undefined)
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
    setShownMap(created)
    watch(created)
    watchProblem(created)
    const pickable = ["stay", "stay-name", "trip-line"]
    created.on("style.load", () => {
      addLayers(created)
      const { entries, selected, oneColor, position, dots } = latest.current
      showEntries(created, entries, oneColor)
      ;(created.getSource("position") as GeoJSONSource).setData(positionOf(position))
      ;(created.getSource("dots") as GeoJSONSource).setData(dotsOf(dots))
      highlight(created, entries, selected, !oneColor)
    })
    created.on("idle", () => nameDrawnRings(created))
    created.on("click", (event) => {
      // Before the style is there, asking for these layers is an error.
      if (!created.getLayer("stay")) return
      const { entries, dots, onDot, onSelect } = latest.current
      const { x, y } = event.point
      const around: [LngLat, LngLat] = [
        [x - REACH, y - REACH],
        [x + REACH, y + REACH]
      ]
      if (onDot && dots) {
        if (created.queryRenderedFeatures(around, { layers: ["dots", "trip-line"] }).length) {
          const points = coordinatesOf(dots)
          const away = (i: number) => created.project(points[i]).dist(event.point)
          onDot(points.reduce((best, _, i) => (away(i) < away(best) ? i : best), 0))
          return
        }
      }
      const [hit] = [
        ...created.queryRenderedFeatures(event.point, { layers: pickable }),
        ...created.queryRenderedFeatures(around, { layers: ["trip-line"] })
      ]
      // Right after a day change the map can still show the old day's features.
      const index = hit?.properties.entry as number
      const picked = entries[index]
      const entry = picked ? index : null
      if (!PHONE.matches) {
        clicked.current = entry
        setSpot(picked ? spotOf(created, picked, event) : null)
      }
      onSelect(entry)
    })
    // One pair for all three, or moving from a name onto its ring would leave the ring with the default cursor.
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
    showEntries(current, entries, oneColor)
    if ((!entries.length && !position) || (fitOnce && fitted.current) || (spot && selected.length)) return
    // A named place changes the entries but not the pick, so the map stays on it.
    fitTo(current, entries, selected, position, false)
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
    if (current.getLayer("stay")) highlight(current, entries, selected, !oneColor)
    const entry = clicked.current
    clicked.current = undefined
    if (entry === null ? !selected.length : entry !== undefined && selected.includes(entry)) return
    setSpot(null)
    fitTo(current, entries, selected, position, true)
  }, [selectedKey])

  const labelled = spot !== null && Boolean(spotLabel)
  useEffect(() => {
    if (!labelled) return
    const popup = new Popup({
      anchor: spot.anchor,
      className: "day-map-label",
      closeButton: false,
      closeOnClick: false,
      focusAfterOpen: false,
      maxWidth: "none",
      offset: spot.offset,
      padding: MAP_PADDING
    })
    popup.setLngLat(spot.at).setDOMContent(spotBox).addTo(map.current!)
    return () => void popup.remove()
  }, [spot, labelled])

  const refit = useCallback(() => {
    const current = map.current
    if (!current) return
    const { entries, selected, position } = latest.current
    current.resize()
    fitTo(current, entries, selected, position, false)
  }, [])

  function pickLayer(picked: MapLayer | null) {
    if (picked?.id === layer?.id) return
    setLayer(picked)
    keepPicked(picked)
    map.current!.setStyle(styleOf(picked), { diff: false })
  }

  return (
    <section ref={frame} className="day-map" aria-label={label}>
      <div ref={container} className="day-map-canvas" inert={problem !== null} />
      {problem && (
        <MapUnavailable text={unavailableText} busy={problem === "retrying"} onRetry={() => retry(styleOf(layer))} />
      )}
      <div className="day-map-controls">
        <MapLayersMenu layer={layer} onPick={pickLayer} onManage={onManageLayers} />
        {(entries.length > 0 || position) && <FullScreenButton target={frame} onChange={refit} />}
        {!problem && (
          <>
            <ZoomButtons map={map} />
            {shownMap && <CompassButton map={shownMap} />}
          </>
        )}
      </div>
      {!problem && credits.length > 0 && (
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
      {createPortal(spotLabel, spotBox)}
      {children}
    </section>
  )
}
