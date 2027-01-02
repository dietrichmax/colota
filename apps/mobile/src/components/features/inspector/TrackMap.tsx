/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import React, { useRef, useEffect, useMemo, useState, useCallback } from "react"
import { View, StyleSheet } from "react-native"
import { GeoJSONSource, Layer, type PressEventWithFeatures, type ViewPadding } from "@maplibre/maplibre-react-native"
import type { NativeSyntheticEvent } from "react-native"
import { LocateFixed } from "lucide-react-native"
import { haversine } from "@colota/shared"
import { useMapLayers } from "../../../hooks/useMapLayers"
import { ThemeColors, Trip } from "../../../types/global"
import { getTripColor } from "../../../utils/trips"
import { MapActionButton } from "../map/MapActionButton"
import { ColotaMapView, ColotaMapRef } from "../map/ColotaMapView"
import {
  buildTripTerminalsGeoJSON,
  buildTrackSegmentsGeoJSON,
  buildTrackPointsGeoJSON,
  computeTrackBounds,
  TRACK_CASING_STYLE,
  TRACK_LINE_STYLE,
  type TrackLocation
} from "../map/mapUtils"
import type { Stay } from "../../../utils/timeline"
import { STAY_TOP_LAYER, StayLayers } from "./StayLayers"
import {
  DEFAULT_MAP_ZOOM,
  MAP_ANIMATION_DURATION_MS,
  MAP_FLY_DURATION_MS,
  WORLD_MAP_ZOOM,
  size,
  space
} from "../../../constants"
import { t } from "../../../i18n/t"
import { logger } from "../../../utils/logger"

const FOCUSED_FILTER: ["==", ["get", "focused"], true] = ["==", ["get", "focused"], true]
const START_FILTER: ["==", ["get", "kind"], "start"] = ["==", ["get", "kind"], "start"]
// A source press bubbles to the map press, and the point source can report after the line source.
const FEATURE_PRESS_WINDOW_MS = 200
const LINE_PRESS_DEFER_MS = 80
const END_FILTER: ["==", ["get", "kind"], "end"] = ["==", ["get", "kind"], "end"]
// A ring stands at its stay's centre, so a trip end farther off, after a gap in the track, keeps its mark.
const RING_COVERS_METERS = 50
export const POINT_HITBOX: ViewPadding = {
  top: size.touch / 2,
  right: size.touch / 2,
  bottom: size.touch / 2,
  left: size.touch / 2
}

const HAS_NOTE = ["!=", ["get", "note"], ""]
// Points take taps from the line under them, so a day shows them only one level above a picked stay's zoom.
const DAY_POINTS_ZOOM = DEFAULT_MAP_ZOOM + 1

const NO_TRIPS: ReadonlySet<number> = new Set()

type Bounds = NonNullable<ReturnType<typeof computeTrackBounds>>

// A degree of longitude is equally wide on screen at every latitude, so this span caps a fit near z18 on a phone.
const FIT_MIN_LON_SPAN = 0.001

interface Props {
  locations: TrackLocation[]
  colors: ThemeColors
  trips?: Trip[]
  trackColor: string
  /** A new value fits the map to the picked point, stay or trip, or to the whole day. */
  fitVersion?: number
  /** Notes saved this session, by id. */
  noteOverrides?: Record<number, string | undefined>
  selectedPointId?: number | null
  onSelectPoint: (id: number | null) => void
  /** A `Trip.index`, the number the trip rows and `getTripColor` use. */
  focusedTripIndex?: number | null
  onFocusTrip: (index: number | null) => void
  /** Highlighted like a focused trip. */
  selectedTrips?: ReadonlySet<number>
  stays?: Stay[]
  /** A `Stay.key`; a picked stay dims the rest like a focused trip. */
  pickedStayKey?: number | null
  onPickStay?: (key: number | null) => void
  cameraPadding: ViewPadding
  controlsBottom: number
  controlsEnd: number
}

/** Where trips share a road, an unselected one comes first, so a tap adds it. */
function tappedTrip(hits: GeoJSON.Feature[], selected: ReadonlySet<number>): number | undefined {
  const trips = hits.map((hit) => hit.properties?.tripIndex as number).filter((index) => index >= 0)
  return trips.find((index) => !selected.has(index)) ?? trips[0]
}

export function TrackMap({
  locations,
  colors,
  trips,
  trackColor,
  fitVersion,
  noteOverrides,
  selectedPointId,
  onSelectPoint,
  focusedTripIndex,
  onFocusTrip,
  selectedTrips = NO_TRIPS,
  stays,
  pickedStayKey,
  onPickStay,
  cameraPadding,
  controlsBottom,
  controlsEnd
}: Props) {
  const mapRef = useRef<ColotaMapRef>(null)
  const layers = useMapLayers()
  const [showsDay, setShowsDay] = useState(true)
  const [mapReady, setMapReady] = useState(false)
  const [drawnStays, setDrawnStays] = useState<number[]>([])

  const focusedTrip = useMemo(
    () => (focusedTripIndex == null ? undefined : trips?.find((trip) => trip.index === focusedTripIndex)),
    [trips, focusedTripIndex]
  )
  const pickedStay = useMemo(
    () => (pickedStayKey == null ? undefined : stays?.find((stay) => stay.key === pickedStayKey)),
    [stays, pickedStayKey]
  )
  const selecting = selectedTrips.size > 0
  const litTrips = useMemo(
    () => (focusedTripIndex == null ? selectedTrips : new Set([focusedTripIndex])),
    [selectedTrips, focusedTripIndex]
  )
  const selectedIndex = selectedPointId == null ? -1 : locations.findIndex((l) => l.id === selectedPointId)
  const dayBounds = useMemo(() => computeTrackBounds(locations), [locations])
  const fitTarget = useMemo(() => {
    if (selectedIndex >= 0) return computeTrackBounds([locations[selectedIndex]])
    if (pickedStay) return computeTrackBounds([pickedStay])
    if (focusedTrip) {
      return computeTrackBounds(
        locations.slice(focusedTrip.startIndex, focusedTrip.startIndex + focusedTrip.locationCount)
      )
    }
    return dayBounds
  }, [selectedIndex, pickedStay, focusedTrip, locations, dayBounds])
  const fittedVersionRef = useRef(-1)
  // Bounds of the last fit, null once the user moves the map.
  const fittedRef = useRef<Bounds | null>(null)

  // Zero-extent bounds would make fitBounds zoom past the deepest tile level
  const fitCamera = useCallback(
    (camera: NonNullable<ColotaMapRef["camera"]>, bounds: Bounds, duration = MAP_FLY_DURATION_MS) => {
      fittedRef.current = bounds
      if (bounds.sw[0] === bounds.ne[0] && bounds.sw[1] === bounds.ne[1]) {
        camera.setStop({
          center: bounds.sw,
          zoom: DEFAULT_MAP_ZOOM,
          padding: cameraPadding,
          duration,
          easing: "fly"
        })
      } else {
        let [west, east] = [bounds.sw[0], bounds.ne[0]]
        const widen = (FIT_MIN_LON_SPAN - (east - west)) / 2
        if (widen > 0) [west, east] = [west - widen, east + widen]
        camera.fitBounds([west, bounds.sw[1], east, bounds.ne[1]], {
          padding: cameraPadding,
          duration
        })
      }
    },
    [cameraPadding]
  )

  // Fit the same bounds again when the padding changes, for example after the sheet moved.
  useEffect(() => {
    const camera = mapRef.current?.camera
    if (camera && fittedRef.current) fitCamera(camera, fittedRef.current, MAP_ANIMATION_DURATION_MS)
  }, [fitCamera])

  useEffect(() => {
    if (!fitTarget || !mapReady || !mapRef.current?.camera) return
    if (fitVersion === fittedVersionRef.current) return
    setShowsDay(fitTarget === dayBounds)
    // Defer to next frame so the map's GL context is fully ready after the style loads
    requestAnimationFrame(() => {
      const camera = mapRef.current?.camera
      if (!camera) return
      fittedVersionRef.current = fitVersion ?? 0
      fitCamera(camera, fitTarget)
    })
  }, [fitTarget, dayBounds, mapReady, fitVersion, fitCamera])

  const handleMapReady = useCallback(() => setMapReady(true), [])

  const handleFitDay = () => {
    if (dayBounds && mapRef.current?.camera) {
      fitCamera(mapRef.current.camera, dayBounds)
      setShowsDay(true)
      if (focusedTripIndex != null) onFocusTrip(null)
      if (pickedStay) onPickStay?.(null)
    }
  }

  const handleRegionChange = useCallback((payload: { isUserInteraction: boolean }) => {
    if (payload.isUserInteraction) {
      fittedRef.current = null
      setShowsDay(false)
    }
  }, [])

  // Owning trip per point, -1 when segmentTrips dropped the segment. Keyed on startIndex,
  // since a running locationCount sum skips over dropped segments
  const tripIdByPoint = useMemo(() => {
    if (!trips) return undefined
    const ids = new Int32Array(locations.length).fill(-1)
    trips.forEach((trip, tripId) => {
      const end = Math.min(trip.startIndex + trip.locationCount, locations.length)
      for (let i = trip.startIndex; i < end; i++) ids[i] = tripId
    })
    return ids
  }, [trips, locations])

  // Line breaks between trips, and on both sides of every dropped point
  const skipIndices = useMemo(() => {
    if (!tripIdByPoint) return undefined
    const indices = new Set<number>()
    for (let i = 1; i < tripIdByPoint.length; i++) {
      if (tripIdByPoint[i] < 0 || tripIdByPoint[i] !== tripIdByPoint[i - 1]) indices.add(i)
    }
    return indices
  }, [tripIdByPoint])

  const locationColors = useMemo(() => {
    if (!tripIdByPoint || !trips) return locations.map(() => trackColor)
    return Array.from(tripIdByPoint, (tripId) => (tripId < 0 ? trackColor : getTripColor(trips[tripId].index)))
  }, [tripIdByPoint, trips, locations, trackColor])

  const locationTrips = useMemo(() => {
    if (!tripIdByPoint || !trips) return undefined
    return Array.from(tripIdByPoint, (tripId) => (tripId < 0 ? -1 : trips[tripId].index))
  }, [tripIdByPoint, trips])

  const segmentsGeoJSON = useMemo(
    () =>
      buildTrackSegmentsGeoJSON(locations, colors, {
        skipIndices,
        locationColors,
        locationTrips,
        focusedTrips: litTrips
      }),
    [locations, colors, skipIndices, locationColors, locationTrips, litTrips]
  )
  const pointsGeoJSON = useMemo(() => {
    const locs =
      !noteOverrides || Object.keys(noteOverrides).length === 0
        ? locations
        : locations.map((l) => (l.id != null && l.id in noteOverrides ? { ...l, note: noteOverrides[l.id] } : l))
    return buildTrackPointsGeoJSON(locs, colors, locationColors, locationTrips)
  }, [locations, colors, locationColors, locationTrips, noteOverrides])

  const hasFocus = litTrips.size > 0 || pickedStay != null
  const lineStyles = useMemo(() => {
    const lineOpacity = ["case", ["any", !hasFocus, ["get", "focused"]], 1, 0.4]
    return {
      casing: { ...TRACK_CASING_STYLE, lineColor: colors.card, lineOpacity },
      line: { ...TRACK_LINE_STYLE, lineWidth: ["case", ["get", "focused"], 5, 3], lineOpacity },
      // Drawn again in their own layers above the rest, so the focused trip is never under a later one.
      casingFocused: { ...TRACK_CASING_STYLE, lineColor: colors.card, lineWidth: 7 },
      lineFocused: { ...TRACK_LINE_STYLE, lineWidth: 5 }
    }
  }, [hasFocus, colors.card])

  const pointStyle = useMemo((): any => {
    const lit: unknown[] = ["any", !hasFocus]
    for (const index of litTrips) lit.push(["==", ["get", "tripIndex"], index])
    const dimmed = (opacity: number) => ["case", lit, opacity, opacity * 0.4]
    return {
      // Set only with a highlighted trip, because equal sort keys reverse the draw order.
      ...(litTrips.size > 0 && { circleSortKey: ["case", lit, 1, 0] }),
      circleRadius: ["case", HAS_NOTE, 5, 4],
      circleColor: ["get", "color"],
      circleOpacity: ["case", HAS_NOTE, dimmed(1), dimmed(0.4)],
      circleStrokeColor: ["get", "color"],
      circleStrokeWidth: ["case", HAS_NOTE, 2, 1.5],
      circleStrokeOpacity: dimmed(1)
    }
  }, [hasFocus, litTrips])

  const terminalsGeoJSON = useMemo(() => {
    const terminalTrips = trips
      ? trips.map((trip) => ({
          index: trip.index,
          color: getTripColor(trip.index),
          locations: locations.slice(trip.startIndex, trip.startIndex + trip.locationCount)
        }))
      : [{ index: 0, color: trackColor, locations }]
    const covered = new Set(
      stays?.flatMap((stay) =>
        [stay.from, stay.to].filter(
          (end) => haversine(end.latitude, end.longitude, stay.latitude, stay.longitude) <= RING_COVERS_METERS
        )
      )
    )
    return buildTripTerminalsGeoJSON(terminalTrips, litTrips, covered)
  }, [trips, trackColor, locations, litTrips, stays])
  const terminalStyles = useMemo(() => {
    const opacity = ["case", ["any", !hasFocus, ["get", "focused"]], 1, 0.4] as any
    return {
      start: {
        circleRadius: 6,
        circleColor: ["get", "color"] as any,
        circleStrokeColor: colors.card,
        circleStrokeWidth: 2,
        circleOpacity: opacity,
        circleStrokeOpacity: opacity
      },
      end: {
        circleRadius: 5,
        circleColor: colors.card,
        circleStrokeColor: ["get", "color"] as any,
        circleStrokeWidth: 3,
        circleOpacity: opacity,
        circleStrokeOpacity: opacity
      }
    }
  }, [hasFocus, colors.card])

  const focusedTrips = useMemo(() => trips?.filter((trip) => litTrips.has(trip.index)) ?? [], [trips, litTrips])

  const highlightGeoJSON = useMemo(() => {
    const selected = selectedIndex >= 0 ? locations[selectedIndex] : null
    const coord = selected ? [selected.longitude, selected.latitude] : null
    const color = selectedIndex >= 0 ? locationColors[selectedIndex] : trackColor
    return {
      type: "FeatureCollection" as const,
      features: [
        {
          type: "Feature" as const,
          properties: { color, visible: coord ? 1 : 0 },
          geometry: { type: "Point" as const, coordinates: coord ?? [0, 0] }
        }
      ]
    }
  }, [selectedIndex, locations, locationColors, trackColor])

  const highlightStyle = useMemo(
    () => ({
      circleRadius: 8,
      circleColor: ["get", "color"] as any,
      circleOpacity: ["get", "visible"] as any,
      circleStrokeColor: colors.card,
      circleStrokeWidth: ["*", 2.5, ["get", "visible"]] as any
    }),
    [colors.card]
  )

  const lastFeaturePressRef = useRef(0)
  const lastPointPressRef = useRef(0)
  const lastStayPressRef = useRef(0)
  const linePressTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => () => clearTimeout(linePressTimer.current ?? undefined), [])

  const handlePointPress = useCallback(
    (event: NativeSyntheticEvent<PressEventWithFeatures>) => {
      const hits = event.nativeEvent.features
      // Where two trips share a road, the point of the trip drawn on top is the one the finger meant.
      const id = (hits.find((f) => f.properties?.tripIndex === focusedTripIndex) ?? hits[0])?.properties?.id
      if (typeof id !== "number" || id < 0) return
      // A stay's ring is drawn over the points, so a tap on both is the ring's.
      if (Date.now() - lastStayPressRef.current < FEATURE_PRESS_WINDOW_MS) return
      lastFeaturePressRef.current = Date.now()
      lastPointPressRef.current = Date.now()
      if (linePressTimer.current) {
        clearTimeout(linePressTimer.current)
        linePressTimer.current = null
      }
      onSelectPoint(id)
    },
    [onSelectPoint, focusedTripIndex]
  )

  const handleStayPress = useCallback(
    (event: NativeSyntheticEvent<PressEventWithFeatures>) => {
      const hits = event.nativeEvent.features
      const key = (hits.find((f) => f.properties?.picked) ?? hits[0])?.properties?.key
      if (typeof key !== "number") return
      lastFeaturePressRef.current = Date.now()
      lastPointPressRef.current = Date.now()
      lastStayPressRef.current = Date.now()
      if (linePressTimer.current) {
        clearTimeout(linePressTimer.current)
        linePressTimer.current = null
      }
      onPickStay?.(key)
    },
    [onPickStay]
  )

  const handleLinePress = useCallback(
    (event: NativeSyntheticEvent<PressEventWithFeatures>) => {
      const hits = event.nativeEvent.features
      const tripIndex = selecting
        ? tappedTrip(hits, selectedTrips)
        : (hits.find((f) => f.properties?.focused) ?? hits[0])?.properties?.tripIndex
      if (typeof tripIndex !== "number" || tripIndex < 0) return
      lastFeaturePressRef.current = Date.now()
      if (Date.now() - lastPointPressRef.current < FEATURE_PRESS_WINDOW_MS) return
      if (linePressTimer.current) clearTimeout(linePressTimer.current)
      linePressTimer.current = setTimeout(() => {
        linePressTimer.current = null
        if (Date.now() - lastPointPressRef.current >= FEATURE_PRESS_WINDOW_MS) onFocusTrip(tripIndex)
      }, LINE_PRESS_DEFER_MS)
    },
    [onFocusTrip, selecting, selectedTrips]
  )

  const handleIdle = useCallback(() => {
    mapRef.current?.mapView
      ?.queryRenderedFeatures({ layers: [STAY_TOP_LAYER] })
      .then((rings) => {
        const keys = [...new Set(rings.map((ring) => ring.properties?.key as number))].sort((a, b) => a - b)
        // A map paused behind another screen answers no features, so an empty answer keeps the names it had.
        if (!keys.length) return
        setDrawnStays((drawn) =>
          drawn.length === keys.length && drawn.every((key, i) => key === keys[i]) ? drawn : keys
        )
      })
      .catch((err) => logger.warn("[TrackMap] Failed to read the drawn stays:", err))
  }, [])

  const handleMapPress = useCallback(() => {
    if (Date.now() - lastFeaturePressRef.current < FEATURE_PRESS_WINDOW_MS) return
    onFocusTrip(null)
    onSelectPoint(null)
    onPickStay?.(null)
  }, [onFocusTrip, onSelectPoint, onPickStay])

  const initialCenter = useMemo(
    () => [locations[0]?.longitude ?? 0, locations[0]?.latitude ?? 0] as [number, number],
    [locations]
  )

  const hasPoints = locations.length > 0

  return (
    <View style={StyleSheet.absoluteFill}>
      <ColotaMapView
        ref={mapRef}
        initialCenter={initialCenter}
        initialZoom={WORLD_MAP_ZOOM}
        cameraPadding={cameraPadding}
        controlsBottom={controlsBottom}
        controlsEnd={controlsEnd}
        layers={layers}
        onPress={handleMapPress}
        onRegionDidChange={handleRegionChange}
        onMapReady={handleMapReady}
        onIdle={stays?.length ? handleIdle : undefined}
      >
        {/* Each layer names the one below it: a style reload adds the sources back in no set order. */}
        <GeoJSONSource id="track-segments" data={segmentsGeoJSON} onPress={handleLinePress}>
          <Layer id="track-casing" type="line" style={lineStyles.casing} />
          <Layer id="track-line" type="line" afterId="track-casing" style={lineStyles.line} />
          <Layer
            id="track-casing-focused"
            type="line"
            afterId="track-line"
            filter={FOCUSED_FILTER}
            style={lineStyles.casingFocused}
          />
          <Layer
            id="track-line-focused"
            type="line"
            afterId="track-casing-focused"
            filter={FOCUSED_FILTER}
            style={lineStyles.lineFocused}
          />
        </GeoJSONSource>
        {/* While trips are selected, a tap on a point goes to the line under it. */}
        <GeoJSONSource
          id="track-points"
          data={pointsGeoJSON}
          onPress={selecting ? undefined : handlePointPress}
          hitbox={POINT_HITBOX}
        >
          <Layer
            id="track-point-circles"
            type="circle"
            afterId="track-line-focused"
            filter={["any", HAS_NOTE, [">=", ["zoom"], trips ? DAY_POINTS_ZOOM : 0]] as any}
            style={pointStyle}
          />
        </GeoJSONSource>
        <GeoJSONSource id="trip-terminals" data={terminalsGeoJSON}>
          <Layer
            id="trip-start"
            type="circle"
            afterId="track-point-circles"
            filter={START_FILTER}
            style={terminalStyles.start}
          />
          <Layer id="trip-end" type="circle" afterId="trip-start" filter={END_FILTER} style={terminalStyles.end} />
        </GeoJSONSource>
        {stays && (
          <StayLayers
            stays={stays}
            pickedKey={pickedStay?.key ?? null}
            focusedTrips={focusedTrips}
            dimmed={hasFocus}
            colors={colors}
            drawnKeys={drawnStays}
            onPress={handleStayPress}
            afterId="trip-end"
          />
        )}
        <GeoJSONSource id="trip-terminals-focused" data={terminalsGeoJSON}>
          <Layer
            id="trip-start-focused"
            type="circle"
            afterId={stays ? STAY_TOP_LAYER : "trip-end"}
            filter={["all", START_FILTER, FOCUSED_FILTER]}
            style={terminalStyles.start}
          />
          <Layer
            id="trip-end-focused"
            type="circle"
            afterId="trip-start-focused"
            filter={["all", END_FILTER, FOCUSED_FILTER]}
            style={terminalStyles.end}
          />
        </GeoJSONSource>
        <GeoJSONSource id="highlight-point" data={highlightGeoJSON}>
          <Layer id="highlight-circle" type="circle" afterId="trip-end-focused" style={highlightStyle} />
        </GeoJSONSource>
      </ColotaMapView>

      {hasPoints && !showsDay && (
        <MapActionButton
          onPress={handleFitDay}
          anchored={false}
          style={[styles.fitDay, { bottom: controlsBottom + size.iconColumn + space.lg, right: controlsEnd }]}
          accessibilityRole="button"
          accessibilityLabel={t("trackMap.fit")}
        >
          <LocateFixed size={size.icon.md} color={colors.textLight} />
        </MapActionButton>
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  fitDay: { position: "absolute" }
})
