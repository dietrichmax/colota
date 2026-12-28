/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { moveToTrash, readTrash, type StoredTrash } from "../api/history.ts"
import { blockKeyOf } from "./keys.ts"
import { countOf, dateReader, type Point } from "./points.ts"
import { openJson, sealJson } from "./sealedJson.ts"

const LABEL = "colota/trash/v1"
const MAX_PLAINTEXT = 16 * 1024
const MAX_RANGES = 500
/** The last second a Date can hold. */
const MAX_SECONDS = 8_640_000_000_000

/** Local dates (YYYY-MM-DD), first and last included, each in its points' own zone. */
export type TrashedDays = { kind: "days"; from: string; to: string; points: number }
/** Ranges of Unix seconds, first and last included; `zone` is where they are shown. */
export type TrashedTimes = {
  kind: "trip" | "point" | "span"
  zone: string
  ranges: [number, number][]
  points: number
}
export type TrashContent = TrashedDays | TrashedTimes

/** What hides points: null for an entry this account's key doesn't open, which hides nothing. */
export type Trashed = { content: TrashContent | null; trashedAt: string }
export type TrashEntry = Trashed & { id: string; purgeAt: string }

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null
const isCount = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0
const isDate = (value: unknown): value is string => {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const date = new Date(`${value}T00:00:00Z`)
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value)
}
const isRange = (value: unknown): value is [number, number] =>
  Array.isArray(value) && value.length === 2 && value.every(isCount) && value[0] <= value[1] && value[1] <= MAX_SECONDS

/** The content as FORMATS.md has it, or null when it breaks a rule there. A kind it doesn't know reads as a span. */
export function contentOf(fields: unknown): TrashContent | null {
  if (!isObject(fields)) return null
  const { kind, from, to, zone, ranges, points } = fields
  if (!isCount(points)) return null
  if (kind === "days") return isDate(from) && isDate(to) && from <= to ? { kind, from, to, points } : null
  if (typeof zone !== "string" || !Array.isArray(ranges)) return null
  if (!ranges.length || ranges.length > MAX_RANGES || !ranges.every(isRange)) return null
  return { kind: kind === "trip" || kind === "point" ? kind : "span", zone, ranges, points }
}

/** The trash as its readers need it, opened under the account's key. */
export async function openTrash(recoveryKey: Uint8Array, stored: StoredTrash[]): Promise<TrashEntry[]> {
  const blockKey = await blockKeyOf(recoveryKey)
  return Promise.all(
    stored.map(async ({ id, sealed, trashedAt, purgeAt }) => ({
      id,
      trashedAt,
      purgeAt,
      content: contentOf(await openJson(blockKey, [LABEL, id], sealed))
    }))
  )
}

export const readOpenTrash = async (recoveryKey: Uint8Array) => openTrash(recoveryKey, await readTrash())

export type MoveToTrash = (content: TrashContent) => Promise<TrashEntry | null>

/**
 * Moves points to the trash; null when that didn't work. The same content tried again keeps its ID, so a try whose
 * answer got lost adds no second entry.
 */
export function trashMover(recoveryKey: Uint8Array, store = moveToTrash): MoveToTrash {
  let failed: { id: string; content: string } | null = null
  return async (content) => {
    // Too many ranges: stored, it would hide nothing.
    if (!contentOf(content)) return null
    const wanted = JSON.stringify(content)
    const id = failed?.content === wanted ? failed.id : crypto.randomUUID()
    failed = { id, content: wanted }
    const sealed = await sealJson(await blockKeyOf(recoveryKey), [LABEL, id], content, MAX_PLAINTEXT)
    const stored = sealed && (await store(id, sealed))
    if (!stored) return null
    failed = null
    return { id, content, trashedAt: stored.trashedAt, purgeAt: stored.purgeAt }
  }
}

/** The content that hides the points `picked` picks, a range per run of them, or null when it picks none. */
export function timesOf(
  kind: TrashedTimes["kind"],
  points: Point[],
  picked: (point: Point) => boolean
): TrashedTimes | null {
  const ranges: [number, number][] = []
  const found: Point[] = []
  let running = false
  for (const point of points) {
    if (!picked(point)) {
      running = false
      continue
    }
    if (running) ranges[ranges.length - 1][1] = point.at
    else ranges.push([point.at, point.at])
    running = true
    found.push(point)
  }
  return found.length ? { kind, zone: found[0].zoneName, ranges, points: countOf(found) } : null
}

/** The ranges in time order, those that touch made one. */
function merged(ranges: [number, number][]): [number, number][] {
  const out: [number, number][] = []
  for (const [from, to] of ranges.toSorted((a, b) => a[0] - b[0])) {
    const last = out.at(-1)
    if (last && from <= last[1]) last[1] = Math.max(last[1], to)
    else out.push([from, to])
  }
  return out
}

/**
 * The points outside the trash, of `points` in time order: an entry hides those whose time lies in one of its ranges, or
 * whose local date in their own zone lies in its dates, and that were recorded until it was trashed, so a trashed today
 * fills again. The app and the phone's purge use the same rule.
 */
export function withoutTrash(points: Point[], trash: Trashed[]): Point[] {
  const days: (TrashedDays & { until: number })[] = []
  const times: [number, number][] = []
  for (const { content, trashedAt } of trash) {
    const until = Math.floor(Date.parse(trashedAt) / 1000)
    if (content?.kind === "days") days.push({ ...content, until })
    else for (const [from, to] of content?.ranges ?? []) if (from <= until) times.push([from, Math.min(to, until)])
  }
  if (!days.length && !times.length) return points
  const ranges = merged(times)
  const localDate = dateReader()
  const inDays = (point: Point) => {
    if (!days.length) return false
    const date = localDate(point)
    return days.some(({ from, to, until }) => date >= from && date <= to && point.at <= until)
  }
  const kept: Point[] = []
  let next = 0
  let cut = false
  for (const point of points) {
    while (next < ranges.length && ranges[next][1] < point.at) next++
    const hidden = (next < ranges.length && ranges[next][0] <= point.at) || inDays(point)
    // A summary's path leads over the points before it, so after a hidden one the distance is measured straight.
    if (!hidden) kept.push(cut && point.path !== undefined ? { ...point, path: undefined } : point)
    cut = hidden
  }
  return kept
}
