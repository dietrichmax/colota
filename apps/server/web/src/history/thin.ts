/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { DEFAULT_GAP_SECONDS, haversine } from "../../../../../packages/shared/src/trips.ts"

/**
 * Which points of a UTC day a summary block keeps, so a year opens a few hundred points a day instead of thousands.
 * The phone thins, `fixtures/thin` pins the rule on both sides, and the browser cuts the kept points by the trip rule
 * as it cuts all of them: the same trips with the same start, end, extent and, through `path`, distance.
 */

/** How far, in meters, the kept line may leave the points it stands for. */
const THIN_TOLERANCE_METERS = 25

type ThinPoint = { latitude: number; longitude: number; timestamp: number }

/**
 * A kept point: its index, how many points it stands for (itself and the dropped ones before it) and the length in
 * centimeters of the path from the kept point before it through the dropped ones, 0 for the first.
 */
type Kept = { index: number; count: number; path: number }

/**
 * Thins points sorted by time, which `dateOf` names the local date of. Pieces end at every gap of the trip rule, every
 * change of local date and before every point a split edit starts a trip at (`splitBefore`). A piece keeps its first
 * and last point, the points at its northern, southern, eastern and western edge, the points Douglas-Peucker needs for
 * `THIN_TOLERANCE_METERS` and enough points that no two kept ones lie a gap apart. A trip is a run of pieces, so it
 * keeps its ends, its extent and its gaps, and every trip edit keeps both its points.
 */
export function thinPoints(
  points: ThinPoint[],
  dateOf: (index: number) => string,
  splitBefore: (index: number) => boolean = () => false
): Kept[] {
  const keep = new Set<number>()
  let start = 0
  for (let i = 1; i <= points.length; i++) {
    if (
      i < points.length &&
      points[i].timestamp - points[i - 1].timestamp < DEFAULT_GAP_SECONDS &&
      dateOf(i) === dateOf(i - 1) &&
      !splitBefore(i)
    ) {
      continue
    }
    thinPiece(points, start, i - 1, keep)
    start = i
  }
  const kept: Kept[] = []
  let path = 0
  let count = 0
  for (let i = 0; i < points.length; i++) {
    if (i > 0)
      path += haversine(points[i - 1].latitude, points[i - 1].longitude, points[i].latitude, points[i].longitude)
    count++
    if (!keep.has(i)) continue
    kept.push({ index: i, count, path: kept.length ? Math.round(path * 100) : 0 })
    path = 0
    count = 0
  }
  return kept
}

function thinPiece(points: ThinPoint[], first: number, last: number, keep: Set<number>) {
  const piece = new Set([first, last])
  let [north, south, east, west] = [first, first, first, first]
  for (let i = first; i <= last; i++) {
    if (points[i].latitude > points[north].latitude) north = i
    if (points[i].latitude < points[south].latitude) south = i
    if (points[i].longitude > points[east].longitude) east = i
    if (points[i].longitude < points[west].longitude) west = i
  }
  for (const edge of [north, south, east, west]) piece.add(edge)
  simplify(points, first, last, piece)
  const sorted = [...piece].sort((a, b) => a - b)
  for (let k = 1; k < sorted.length; k++) {
    let from = sorted[k - 1]
    while (points[sorted[k]].timestamp - points[from].timestamp >= DEFAULT_GAP_SECONDS) {
      let next = from + 1
      while (points[next + 1].timestamp - points[from].timestamp < DEFAULT_GAP_SECONDS) next++
      piece.add(next)
      from = next
    }
  }
  for (const index of piece) keep.add(index)
}

/** Douglas-Peucker without recursion, so a long day can't overflow the stack. */
function simplify(points: ThinPoint[], first: number, last: number, keep: Set<number>) {
  const spans = [[first, last]]
  while (spans.length) {
    const [from, to] = spans.pop()!
    let farthest = -1
    let distance = THIN_TOLERANCE_METERS
    for (let i = from + 1; i < to; i++) {
      const away = offLine(points[i], points[from], points[to])
      if (away > distance) {
        farthest = i
        distance = away
      }
    }
    if (farthest < 0) continue
    keep.add(farthest)
    spans.push([from, farthest], [farthest, to])
  }
}

export type LatLon = { latitude: number; longitude: number }

const METERS_PER_DEGREE = (6_371_000 * Math.PI) / 180

/** How far `point` lies from the segment from `a` to `b`, in meters, on a plane around `a`. */
export function offLine(point: LatLon, a: LatLon, b: LatLon): number {
  const scale = Math.cos((a.latitude * Math.PI) / 180)
  const x = (p: LatLon) => (p.longitude - a.longitude) * scale * METERS_PER_DEGREE
  const y = (p: LatLon) => (p.latitude - a.latitude) * METERS_PER_DEGREE
  const [px, py, bx, by] = [x(point), y(point), x(b), y(b)]
  const length = bx * bx + by * by
  const t = length ? Math.max(0, Math.min(1, (px * bx + py * by) / length)) : 0
  return Math.hypot(px - t * bx, py - t * by)
}
