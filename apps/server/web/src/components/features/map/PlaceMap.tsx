/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { LngLatBounds, Map as MapLibre } from "maplibre-gl"
import { useCallback, useEffect, useRef, useState } from "react"
import { MAP_ANIMATION_DURATION_MS } from "../../../../../../../packages/shared/src/map.ts"
import { circleOf } from "../../../places/circle.ts"
import { FloatingCredits } from "./FloatingCredits.tsx"
import { MapControls } from "./MapControls.tsx"
import { MapCredits } from "./MapCredits.tsx"
import { useElevation } from "../../../hooks/useElevation.ts"
import { useMapCredits } from "../../../hooks/useMapCredits.ts"
import { useMapLayer } from "../../../hooks/useMapLayer.ts"
import { useMapProblem } from "../../../hooks/useMapProblem.ts"
import { useSheetPan } from "../../../hooks/useSheetPan.ts"
import type { SheetPosition } from "../../ui/sheetPosition.ts"
import { DARK, paddingOver, styleOf, transformRequest } from "./mapSetup.ts"
import { MapUnavailable } from "./MapUnavailable.tsx"
import { addLayers, type MapPlace, mark, PINS, showPlaces } from "./placeLayers.ts"
import "./DayMap.css"
import "./PlaceMap.css"
import "./PlaceMapFrame.css"

type Props = {
  places: MapPlace[]
  label: string
  /** Lets the map be moved and zoomed, with its buttons and credits on it; without it the map only shows. */
  interactive?: boolean
  /** Where a phone's sheet over an interactive map stands; left out without one. */
  sheet?: SheetPosition
  /** The place whose circle an interactive map draws; the others show their pin alone. */
  marked?: string | null
  onMark?: (id: string | null) => void
  onOpen?: (id: string) => void
  /** Opens the layers in Settings, for an admin. */
  onManageLayers?: () => void
}

type Shown = Pick<Props, "places" | "interactive" | "sheet">

function fit(map: MapLibre, { places, interactive, sheet }: Shown, animate: boolean) {
  if (!places.length) return
  const ring = places.flatMap(({ latitude, longitude, radius }) => circleOf(latitude, longitude, radius))
  const bounds = ring.reduce((box, point) => box.extend(point), new LngLatBounds(ring[0], ring[0]))
  map.fitBounds(bounds, {
    padding: interactive ? paddingOver(map, sheet) : 32,
    absolutePadding: true,
    // One place shows with the streets around it.
    maxZoom: interactive && places.length === 1 ? 15 : 17,
    animate,
    duration: MAP_ANIMATION_DURATION_MS
  })
}

/** Places with the circles within which a stay takes their names, fitted to show them all. */
export function PlaceMap({
  places,
  label,
  interactive = false,
  sheet,
  marked = null,
  onMark,
  onOpen,
  onManageLayers
}: Props) {
  const frame = useRef<HTMLElement>(null)
  const container = useRef<HTMLDivElement>(null)
  const map = useRef<MapLibre | null>(null)
  const [shownMap, setShownMap] = useState<MapLibre | null>(null)
  const [layer, pickLayer] = useMapLayer(map, interactive)
  const { credits, watch } = useMapCredits(layer)
  const { elevation, credits: elevationCredits, watch: watchElevation } = useElevation(map, interactive)
  const { problem, watch: watchProblem, retry } = useMapProblem(map)
  const latest = useRef({ places, interactive, sheet, marked, onMark, onOpen, layer })
  latest.current = { places, interactive, sheet, marked, onMark, onOpen, layer }

  useEffect(() => {
    const created = new MapLibre({
      container: container.current!,
      style: styleOf(latest.current.layer),
      transformRequest,
      attributionControl: false,
      interactive,
      center: [0, 20],
      zoom: 1
    })
    map.current = created
    setShownMap(created)
    watch(created)
    watchProblem(created)
    // Before the places' layers are added, which lie over the hillshade.
    watchElevation(created)
    fit(created, latest.current, false)
    created.on("style.load", () => {
      const { places, marked } = latest.current
      addLayers(created, places)
      if (interactive) mark(created, marked)
    })
    if (onOpen) {
      created.on("mousemove", PINS, ({ features }) => {
        created.getCanvas().style.cursor = "pointer"
        latest.current.onMark?.(features![0].properties.id)
      })
      created.on("mouseleave", PINS, () => {
        created.getCanvas().style.cursor = ""
        latest.current.onMark?.(null)
      })
      created.on("click", PINS, ({ features }) => latest.current.onOpen?.(features![0].properties.id))
    }
    const theme = () => created.setStyle(styleOf(latest.current.layer), { diff: false })
    DARK.addEventListener("change", theme)
    return () => {
      DARK.removeEventListener("change", theme)
      created.remove()
      map.current = null
    }
  }, [interactive])

  useSheetPan(map, sheet)

  const shape = JSON.stringify(places)
  useEffect(() => {
    const current = map.current!
    showPlaces(current, places)
    fit(current, latest.current, true)
  }, [shape])

  useEffect(() => {
    if (interactive) mark(map.current!, marked)
  }, [marked])

  const refit = useCallback(() => {
    if (!map.current) return
    map.current.resize()
    fit(map.current, latest.current, false)
  }, [])

  return (
    <figure ref={frame} className={interactive ? "place-map interactive" : "place-map"}>
      <div
        ref={container}
        className="place-map-canvas"
        role={interactive ? "region" : "img"}
        aria-label={label}
        tabIndex={interactive ? undefined : -1}
        inert={problem !== null}
      />
      {problem && (
        <div className="place-map-canvas">
          <MapUnavailable busy={problem === "retrying"} onRetry={() => retry(styleOf(layer))} />
        </div>
      )}
      {interactive && (
        <MapControls
          map={problem ? null : shownMap}
          frame={frame}
          onFullScreen={refit}
          layer={layer}
          onPick={pickLayer}
          elevation={elevation}
          onManage={onManageLayers}
        />
      )}
      {!problem && interactive && <FloatingCredits credits={[...credits, ...elevationCredits]} />}
      {!problem && !interactive && credits.length > 0 && (
        <figcaption>
          <MapCredits credits={credits} />
        </figcaption>
      )}
    </figure>
  )
}
