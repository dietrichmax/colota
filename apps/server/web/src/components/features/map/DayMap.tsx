/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { LngLatBounds, type MapMouseEvent, Map as MapLibre, type Offset, Popup, type PopupOptions } from "maplibre-gl"
import { type ReactNode, type RefObject, useCallback, useEffect, useRef, useState } from "react"
import { createPortal } from "react-dom"
import { MAP_FLY_DURATION_MS } from "../../../../../../../packages/shared/src/map.ts"
import type { Entry, TripEntry } from "../../../history/timeline.ts"
import {
  addLayers,
  coordinatesOf,
  DOTS,
  highlight,
  type LngLat,
  nameDrawnRings,
  showDots,
  showEntries,
  showPosition,
  STAY,
  STAY_NAME,
  TRIP_LINE
} from "./dayLayers.ts"
import { FloatingCredits } from "./FloatingCredits.tsx"
import { MapControls } from "./MapControls.tsx"
import { type EntryPhotosOnMap, MapPhotos } from "./MapPhotos.tsx"
import { MapUnavailable } from "./MapUnavailable.tsx"
import { DARK, MAP_PADDING, paddingOver, styleOf, transformRequest } from "./mapSetup.ts"
import { isOnMap, keepOnMap } from "./pickedLayer.ts"
import { useElevation } from "../../../hooks/useElevation.ts"
import { useMapCredits } from "../../../hooks/useMapCredits.ts"
import { useMapLayer } from "../../../hooks/useMapLayer.ts"
import { useMapProblem } from "../../../hooks/useMapProblem.ts"
import { useSheetPan } from "../../../hooks/useSheetPan.ts"
import type { SheetPosition } from "../../ui/sheetPosition.ts"
import "./DayMap.css"

// A click picks what is this many pixels around it, since the dots and lines are thin.
const REACH = 8

// Beside a trip its label leaves the line in sight; this near an edge MapLibre finds the side with room.
const LABEL_ROOM = { width: 272, height: 80 }

// Clear of the circle around a picked stay, and under it also of its name.
const STAY_OFFSET = {
  center: [0, 0],
  bottom: [0, -32],
  "bottom-left": [0, -32],
  "bottom-right": [0, -32],
  top: [0, 52],
  "top-left": [0, 52],
  "top-right": [0, 52],
  left: [32, 0],
  right: [-32, 0]
} satisfies Offset

/** Where the map was clicked to pick an entry. */
type Spot = { at: LngLat; anchor?: "right"; offset: Offset }

function boundsOf(entries: Entry[], position: LngLat | null): LngLatBounds | null {
  const all = [...entries.flatMap(coordinatesOf), ...(position ? [position] : [])]
  if (!all.length) return null
  return all.reduce((bounds, point) => bounds.extend(point), new LngLatBounds(all[0], all[0]))
}

// Times the usual edge, which leaves room for the photo of a stay at the top.
const PHOTO_ROOM = 1.8

type Shown = Pick<Props, "entries" | "selected" | "position" | "sheet"> & { shownPhotos: Props["photos"] }

/** Fits the map to the picked entries, or else to all of them and the position. */
function fitTo(map: MapLibre, { entries, selected, position = null, sheet, shownPhotos }: Shown, animate: boolean) {
  const picked = selected.flatMap((index) => entries[index] ?? [])
  const bounds = picked.length ? boundsOf(picked, null) : boundsOf(entries, position)
  if (!bounds) return
  // MapLibre only hears later that the box around it changed, as when a phone's sheet comes or goes.
  map.resize()
  const padding = paddingOver(map, sheet)
  // Also while the photos are still being read.
  if (shownPhotos !== undefined) padding.top *= PHOTO_ROOM
  map.fitBounds(bounds, {
    padding,
    absolutePadding: true,
    maxZoom: 16,
    animate,
    duration: MAP_FLY_DURATION_MS
  })
}

function spotOf(map: MapLibre, entry: Entry, { point, lngLat }: MapMouseEvent): Spot {
  if (entry.kind === "stay") return { at: coordinatesOf(entry)[0], offset: STAY_OFFSET }
  const { width, height } = LABEL_ROOM
  const room = point.x > width && point.y > height && point.y < map.getContainer().clientHeight - height
  return { at: [lngLat.lng, lngLat.lat], anchor: room ? "right" : undefined, offset: 16 }
}

/** Puts the label of a stay under its ring, or left of it near the bottom, since its photos stand above. */
function clearOfPhotos(map: MapLibre, at: LngLat): PopupOptions {
  const { clientHeight } = map.getContainer()
  const { x, y } = map.project(at)
  // With no room left above, MapLibre goes below and still keeps off the sides.
  if (y + STAY_OFFSET.top[1] + LABEL_ROOM.height < clientHeight) {
    return { padding: { ...MAP_PADDING, top: clientHeight } }
  }
  return x > LABEL_ROOM.width ? { anchor: "right" } : {}
}

type Props = {
  entries: Entry[]
  /** The entries to bring forward; the rest dim. The map zooms to them unless a click on it picked them. */
  selected: number[]
  /** Names the selection at the spot that was clicked, except beside a `sheet`, whose row does. */
  spotLabel?: ReactNode
  /** Where a phone's sheet over the map stands, null while none does; left out on a page without one. */
  sheet?: SheetPosition | null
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
  /** The photos the map can show, null until they are read or without Immich; left out on a map without photos. */
  photos?: EntryPhotosOnMap | null
  /** What goes on the whole screen in place of the map alone. */
  screen?: RefObject<HTMLElement | null>
}

export function DayMap({
  entries,
  selected,
  spotLabel,
  sheet,
  children,
  oneColor = false,
  label,
  unavailableText,
  onSelect,
  position = null,
  fitOnce = false,
  dots = null,
  onDot,
  onManageLayers,
  photos,
  screen
}: Props) {
  const frame = useRef<HTMLElement>(null)
  const container = useRef<HTMLDivElement>(null)
  const map = useRef<MapLibre | null>(null)
  const [shownMap, setShownMap] = useState<MapLibre | null>(null)
  const [layer, pickLayer] = useMapLayer(map)
  const { credits, watch } = useMapCredits(layer)
  const { elevation, credits: elevationCredits, watch: watchElevation } = useElevation(map)
  const { problem, watch: watchProblem, retry } = useMapProblem(map)
  const fitted = useRef(false)
  const [spot, setSpot] = useState<Spot | null>(null)
  const [photosOn, setPhotosOn] = useState(() => isOnMap("photos"))
  const shownPhotos = photosOn ? photos : undefined
  const [spotBox] = useState(() => document.createElement("div"))
  // The entry the last click on the map picked, null for an empty spot, until the selection follows.
  const clicked = useRef<number | null>(undefined)
  const current = { entries, selected, oneColor, onSelect, position, dots, onDot, layer, sheet, shownPhotos }
  const latest = useRef(current)
  latest.current = current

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
    // Before the day's layers are added, which lie over the hillshade.
    watchElevation(created)
    const pickable = [STAY, STAY_NAME, TRIP_LINE]
    created.on("style.load", () => {
      addLayers(created)
      const { entries, selected, oneColor, position, dots } = latest.current
      showEntries(created, entries, oneColor)
      showPosition(created, position)
      showDots(created, dots)
      highlight(created, entries, selected, !oneColor)
    })
    created.on("idle", () => nameDrawnRings(created))
    created.on("click", (event) => {
      // Before the style is there, asking for these layers is an error.
      if (!created.getLayer(STAY)) return
      const { entries, dots, onDot, onSelect, sheet } = latest.current
      const { x, y } = event.point
      const around: [LngLat, LngLat] = [
        [x - REACH, y - REACH],
        [x + REACH, y + REACH]
      ]
      if (onDot && dots) {
        if (created.queryRenderedFeatures(around, { layers: [DOTS, TRIP_LINE] }).length) {
          const points = coordinatesOf(dots)
          const away = (i: number) => created.project(points[i]).dist(event.point)
          onDot(points.reduce((best, _, i) => (away(i) < away(best) ? i : best), 0))
          return
        }
      }
      const [hit] = [
        ...created.queryRenderedFeatures(event.point, { layers: pickable }),
        ...created.queryRenderedFeatures(around, { layers: [TRIP_LINE] })
      ]
      // Right after a day change the map can still show the old day's features.
      const index = hit?.properties.entry as number
      const picked = entries[index]
      const entry = picked ? index : null
      // The whole screen shows the map without the sheet.
      if (sheet === undefined || document.fullscreenElement) {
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

  // Before the effects that fit the map, whose move ends this one.
  useSheetPan(map, sheet)

  const [longitude, latitude] = position ?? []
  useEffect(() => {
    const current = map.current!
    showEntries(current, entries, oneColor)
    if ((!entries.length && !position) || (fitOnce && fitted.current) || (spot && selected.length)) return
    // A named place changes the entries but not the pick, so the map stays on it.
    fitTo(current, latest.current, false)
    fitted.current = true
  }, [entries, oneColor])

  useEffect(() => {
    showPosition(map.current!, position)
  }, [longitude, latitude])

  useEffect(() => {
    showDots(map.current!, dots)
  }, [dots])

  const selectedKey = selected.join()
  useEffect(() => {
    const current = map.current!
    if (current.getLayer(STAY)) highlight(current, entries, selected, !oneColor)
    const entry = clicked.current
    clicked.current = undefined
    if (entry === null ? !selected.length : entry !== undefined && selected.includes(entry)) return
    setSpot(null)
    fitTo(current, latest.current, true)
  }, [selectedKey])

  const labelled = spot !== null && Boolean(spotLabel)
  const pick = entries[selected[0]]
  const underPhotos = pick?.kind === "stay" && Boolean(shownPhotos?.byEntry.has(pick))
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
      padding: MAP_PADDING,
      ...(underPhotos && clearOfPhotos(map.current!, spot.at))
    })
    popup.setLngLat(spot.at).setDOMContent(spotBox).addTo(map.current!)
    return () => void popup.remove()
  }, [spot, labelled, underPhotos])

  function switchPhotos(on: boolean) {
    setPhotosOn(on)
    keepOnMap("photos", on)
  }

  const refit = useCallback(() => {
    const current = map.current
    if (!current) return
    fitTo(current, latest.current, false)
    // Back from the whole screen, the sheet names the pick again.
    if (latest.current.sheet !== undefined) setSpot(null)
  }, [])

  return (
    <section ref={frame} className="day-map" aria-label={label}>
      <div ref={container} className="day-map-canvas" inert={problem !== null} />
      {problem && (
        <MapUnavailable text={unavailableText} busy={problem === "retrying"} onRetry={() => retry(styleOf(layer))} />
      )}
      <MapControls
        map={problem ? null : shownMap}
        frame={entries.length > 0 || position ? (screen ?? frame) : undefined}
        onFullScreen={refit}
        layer={layer}
        onPick={pickLayer}
        photos={photos ? { on: photosOn, onSwitch: switchPhotos } : undefined}
        elevation={elevation}
        onManage={onManageLayers}
      />
      {shownPhotos && shownMap && !problem && <MapPhotos map={shownMap} {...shownPhotos} />}
      {!problem && <FloatingCredits credits={[...credits, ...elevationCredits]} />}
      {createPortal(spotLabel, spotBox)}
      {children}
    </section>
  )
}
