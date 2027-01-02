/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { ThemeColors, Geofence } from "../../../types/global"
import { size } from "../../../constants"

/** MapLibre line-layer style for colored track segments (`color` is a per-feature property). */
export const TRACK_LINE_STYLE: any = {
  lineColor: ["get", "color"],
  lineWidth: 3,
  lineCap: "round",
  lineJoin: "round"
}

/** Drawn under `TRACK_LINE_STYLE` on the same source; the caller adds `lineColor` from its theme. */
export const TRACK_CASING_STYLE: any = {
  lineWidth: ["case", ["get", "focused"], 7, 5],
  lineCap: "round",
  lineJoin: "round"
}

// ============================================================================
// SPEED COLOR INTERPOLATION
// ============================================================================

/** Parse a hex color string into [r, g, b] */
function parseHex(hex: string): [number, number, number] {
  const h = hex.replace("#", "")
  return [parseInt(h.substring(0, 2), 16), parseInt(h.substring(2, 4), 16), parseInt(h.substring(4, 6), 16)]
}

/** Linearly interpolate between two hex colors by factor t (0..1) */
export function lerpColor(c1: string, c2: string, t: number): string {
  const a = parseHex(c1)
  const b = parseHex(c2)
  const r = Math.round(a[0] + (b[0] - a[0]) * t)
  const g = Math.round(a[1] + (b[1] - a[1]) * t)
  const bl = Math.round(a[2] + (b[2] - a[2]) * t)
  return `rgb(${r},${g},${bl})`
}

/**
 * Returns a color for a given speed (m/s) using the theme's semantic colors.
 * Speed thresholds: <=2 green, 2-5 green->yellow, 5-8 yellow->red, >=8 red
 */
export function getSpeedColor(speed: number, colors: ThemeColors): string {
  if (speed <= 2) return colors.success
  if (speed >= 8) return colors.error
  if (speed <= 5) return lerpColor(colors.success, colors.warning, (speed - 2) / 3)
  return lerpColor(colors.warning, colors.error, (speed - 5) / 3)
}

// ============================================================================
// GEOGRAPHIC CIRCLE POLYGON
// ============================================================================

const EARTH_RADIUS_M = 6371000

/**
 * Generates a GeoJSON Polygon approximating a circle on the Earth's surface.
 * MapLibre's CircleLayer is screen-space (fixed pixel size), so we need
 * actual polygon geometry for meter-based geofence circles.
 */
export function createCirclePolygon(
  center: [number, number], // [lon, lat]
  radiusMeters: number,
  numPoints: number = 64
): GeoJSON.Polygon {
  const [lon, lat] = center
  const latRad = (lat * Math.PI) / 180
  const lonRad = (lon * Math.PI) / 180
  const d = radiusMeters / EARTH_RADIUS_M

  const coords: [number, number][] = []
  for (let i = 0; i <= numPoints; i++) {
    const bearing = (2 * Math.PI * i) / numPoints
    const pLat = Math.asin(Math.sin(latRad) * Math.cos(d) + Math.cos(latRad) * Math.sin(d) * Math.cos(bearing))
    const pLon =
      lonRad +
      Math.atan2(Math.sin(bearing) * Math.sin(d) * Math.cos(latRad), Math.cos(d) - Math.sin(latRad) * Math.sin(pLat))
    coords.push([(pLon * 180) / Math.PI, (pLat * 180) / Math.PI])
  }

  return { type: "Polygon", coordinates: [coords] }
}

// ============================================================================
// GEOJSON BUILDERS
// ============================================================================

export interface TrackLocation {
  id?: number
  latitude: number
  longitude: number
  timestamp?: number
  accuracy?: number | null
  speed?: number | null
  altitude?: number | null
  note?: string
}

interface TrackSegmentOptions {
  skipIndices?: Set<number>
  locationColors?: string[]
  defaultColor?: string
  /** Trip index per location, -1 outside any trip. */
  locationTrips?: ArrayLike<number>
  focusedTrips?: ReadonlySet<number>
}

/** Build LineString features with a pre-computed `color` property.
 *  Consecutive segments of the same color are merged into a single multi-point LineString
 *  to keep feature count low on long trips (O(color changes) instead of O(points)).
 *  Pass `skipIndices` to leave gaps between trips (indices where a new trip starts).
 *  Pass `locationColors` to override speed-based coloring with per-location colors.
 *  Pass `locationTrips` to stamp each feature with its `tripIndex` and a `focused` flag. */
export function buildTrackSegmentsGeoJSON(
  locations: TrackLocation[],
  colors: ThemeColors,
  options?: TrackSegmentOptions
): GeoJSON.FeatureCollection {
  const { skipIndices, locationColors, defaultColor, locationTrips, focusedTrips } = options ?? {}
  const features: GeoJSON.Feature[] = []

  let currentColor: string | null = null
  let currentTrip = -1
  let currentCoords: [number, number][] = []

  const flush = () => {
    if (currentCoords.length >= 2 && currentColor !== null) {
      features.push({
        type: "Feature",
        properties: {
          color: currentColor,
          tripIndex: currentTrip,
          focused: !!focusedTrips?.has(currentTrip)
        },
        geometry: { type: "LineString", coordinates: currentCoords }
      })
    }
    currentCoords = []
    currentColor = null
    currentTrip = -1
  }

  for (let i = 1; i < locations.length; i++) {
    if (skipIndices?.has(i)) {
      flush()
      continue
    }

    const color = defaultColor
      ? defaultColor
      : locationColors
        ? locationColors[i]
        : getSpeedColor(((locations[i - 1].speed ?? 0) + (locations[i].speed ?? 0)) / 2, colors)
    const trip = locationTrips ? locationTrips[i] : -1

    if (currentColor === null) {
      currentCoords.push([locations[i - 1].longitude, locations[i - 1].latitude])
      currentCoords.push([locations[i].longitude, locations[i].latitude])
      currentColor = color
      currentTrip = trip
    } else if (color === currentColor && trip === currentTrip) {
      currentCoords.push([locations[i].longitude, locations[i].latitude])
    } else {
      flush()
      currentCoords.push([locations[i - 1].longitude, locations[i - 1].latitude])
      currentCoords.push([locations[i].longitude, locations[i].latitude])
      currentColor = color
      currentTrip = trip
    }
  }
  flush()

  return { type: "FeatureCollection", features }
}

export type TerminalTrip = { index: number; color: string; locations: TrackLocation[] }

/** Build one Point per trip end: a `start` and an `end`, in the trip's colour, flagged when focused.
 *  Skips the ends in `covered`, where another marker is drawn. */
export function buildTripTerminalsGeoJSON(
  trips: TerminalTrip[],
  focusedTrips?: ReadonlySet<number>,
  covered?: ReadonlySet<TrackLocation>
): GeoJSON.FeatureCollection {
  const features: GeoJSON.Feature[] = []
  for (const trip of trips) {
    const first = trip.locations[0]
    const last = trip.locations[trip.locations.length - 1]
    if (!first || !last || first === last) continue
    const focused = !!focusedTrips?.has(trip.index)
    for (const [kind, loc] of [
      ["start", first],
      ["end", last]
    ] as const) {
      if (covered?.has(loc)) continue
      features.push({
        type: "Feature",
        properties: { kind, trip: trip.index, color: trip.color, focused },
        geometry: { type: "Point", coordinates: [loc.longitude, loc.latitude] }
      })
    }
  }
  return { type: "FeatureCollection", features }
}

/** Build Point features for each track location with metadata properties.
 *  Pass `locationColors` to override speed-based dot coloring. */
export function buildTrackPointsGeoJSON(
  locations: TrackLocation[],
  colors: ThemeColors,
  locationColors?: string[],
  locationTrips?: number[]
): GeoJSON.FeatureCollection {
  return {
    type: "FeatureCollection",
    features: locations.map((loc, i) => ({
      type: "Feature" as const,
      properties: {
        id: loc.id ?? -1,
        speed: loc.speed ?? 0,
        timestamp: loc.timestamp ?? 0,
        accuracy: loc.accuracy ?? 0,
        altitude: loc.altitude ?? 0,
        note: loc.note ?? "",
        tripIndex: locationTrips?.[i] ?? -1,
        color: locationColors ? locationColors[i] : getSpeedColor(loc.speed ?? 0, colors)
      },
      geometry: {
        type: "Point" as const,
        coordinates: [loc.longitude, loc.latitude]
      }
    }))
  }
}

/**
 * Builds the circles and labels of geofences. The zone with `pausedId` is `warning`, the others are `primary`.
 */
export function buildGeofencesGeoJSON(
  geofences: (Pick<Geofence, "name" | "lat" | "lon" | "radius"> & Partial<Pick<Geofence, "id">>)[],
  colors: ThemeColors,
  pausedId: number | null = null
): { fills: GeoJSON.FeatureCollection; labels: GeoJSON.FeatureCollection } {
  const fills: GeoJSON.Feature[] = []
  const labels: GeoJSON.Feature[] = []

  for (const zone of geofences) {
    const fillColor = zone.id === pausedId ? colors.warning : colors.primary
    fills.push({
      type: "Feature",
      properties: {
        id: zone.id,
        name: zone.name,
        fillColor,
        fillOpacity: 0.12,
        strokeColor: fillColor,
        radius: zone.radius
      },
      geometry: createCirclePolygon([zone.lon, zone.lat], zone.radius)
    })

    labels.push({
      type: "Feature",
      properties: {
        name: zone.name,
        textColor: fillColor
      },
      geometry: {
        type: "Point",
        coordinates: [zone.lon, zone.lat]
      }
    })
  }

  return {
    fills: { type: "FeatureCollection", features: fills },
    labels: { type: "FeatureCollection", features: labels }
  }
}

/** Compute the bounding box [sw, ne] for a set of track locations */
export function computeTrackBounds(locations: TrackLocation[]): { sw: [number, number]; ne: [number, number] } | null {
  if (locations.length === 0) return null
  let minLon = Infinity,
    minLat = Infinity,
    maxLon = -Infinity,
    maxLat = -Infinity
  for (const loc of locations) {
    if (loc.longitude < minLon) minLon = loc.longitude
    if (loc.latitude < minLat) minLat = loc.latitude
    if (loc.longitude > maxLon) maxLon = loc.longitude
    if (loc.latitude > maxLat) maxLat = loc.latitude
  }
  return {
    sw: [minLon, minLat],
    ne: [maxLon, maxLat]
  }
}

const METERS_PER_DEGREE = 111_320

/** MapLibre throws on a latitude beyond the poles, and a typed radius can reach past them. */
const MAX_LATITUDE = 85

/** The box around every zone's circle, for fitBounds. */
export function geofenceBounds(
  geofences: Pick<Geofence, "lat" | "lon" | "radius">[]
): [number, number, number, number] {
  let west = Infinity
  let south = Infinity
  let east = -Infinity
  let north = -Infinity
  for (const zone of geofences) {
    const dLat = zone.radius / METERS_PER_DEGREE
    const dLon = zone.radius / (METERS_PER_DEGREE * Math.cos((zone.lat * Math.PI) / 180))
    west = Math.min(west, zone.lon - dLon)
    east = Math.max(east, zone.lon + dLon)
    south = Math.min(south, zone.lat - dLat)
    north = Math.max(north, zone.lat + dLat)
  }
  return [west, Math.max(south, -MAX_LATITUDE), east, Math.min(north, MAX_LATITUDE)]
}

/** A zone circle takes a 48 dp target like a point does. */
export const ZONE_HITBOX = { top: size.touch / 2, right: size.touch / 2, bottom: size.touch / 2, left: size.touch / 2 }

/** Where circles overlap, the smallest is the one the finger meant; it is the one the others hide. */
export function pickSmallestZone(features: GeoJSON.Feature[]): number | null {
  let best: { id: number; radius: number } | null = null
  for (const f of features) {
    const id = f.properties?.id
    const radius = f.properties?.radius ?? Infinity
    if (typeof id !== "number") continue
    if (!best || radius < best.radius) best = { id, radius }
  }
  return best?.id ?? null
}
