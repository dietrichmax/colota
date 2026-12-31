/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

export type Credit = { url?: string; label: string }

// Longer ones are no credits, and the patterns below get slow on hostile text.
const MAX_LENGTH = 2000
const LINK = /<a\s([^>]*)>(.*?)<\/a>/gis
const HREF = /href\s*=\s*["']?([^"'\s>]+)/i
const ENTITIES: Record<string, string> = { amp: "&", copy: "©", gt: ">", lt: "<", nbsp: " ", quot: '"', reg: "®" }

const decode = (text: string) =>
  text.replace(/&(?:#(\d{1,6})|#x([0-9a-f]{1,5})|([a-z]+));/gi, (whole, decimal, hex, name) =>
    name
      ? (ENTITIES[name.toLowerCase()] ?? whole)
      : String.fromCodePoint(Math.min(decimal ? Number(decimal) : parseInt(hex, 16), 0x10ffff))
  )

/** Without tags and the separators providers put between two links. */
const textOf = (html: string) =>
  decode(html.replace(/<[^>]*>/g, " "))
    .replace(/\s+/g, " ")
    .replace(/^[\s|,·]+|[\s|,·]+$/g, "")

/** The credits a map's provider names as HTML, as text and https links only, since any provider can write them. */
export function creditsFrom(named: unknown): Credit[] {
  if (typeof named !== "string") return []
  const html = named.slice(0, MAX_LENGTH)
  const credits: Credit[] = []
  let end = 0
  for (const link of html.matchAll(LINK)) {
    const url = URL.parse(decode(HREF.exec(link[1])?.[1] ?? ""))
    credits.push({ label: textOf(html.slice(end, link.index)) })
    credits.push({ label: textOf(link[2]), ...(url?.protocol === "https:" && { url: url.href }) })
    end = link.index + link[0].length
  }
  credits.push({ label: textOf(html.slice(end)) })
  return credits.filter(({ label }) => label)
}

/** West, south, east and north. */
export type View = [number, number, number, number]
type Ring = [number, number][]
type Area = { label: string; url: unknown; minZoom: number; maxZoom: number; bounds: View; polygons: Ring[][] | null }

const isView = (value: unknown): value is View =>
  Array.isArray(value) && value.length === 4 && value.every(Number.isFinite)
const isRing = (value: unknown): value is Ring =>
  Array.isArray(value) && value.every((point) => Array.isArray(point) && point.slice(0, 2).every(Number.isFinite))

/** The sources of a file of credits by area, bottom to top; null when it isn't one, so no credit goes missing. */
export function creditAreas(file: any): Area[] | null {
  if (!Array.isArray(file?.sources)) return null
  const areas: Area[] = []
  for (const { short, url, minzoom = 0, maxzoom = Infinity, bounds, coverage = null } of file.sources) {
    const drawn = coverage === null || (Array.isArray(coverage) && coverage.flat().every(isRing))
    if (typeof short !== "string" || !isView(bounds) || !drawn) return null
    areas.push({ label: short, url, minZoom: minzoom, maxZoom: maxzoom, bounds, polygons: coverage })
  }
  return areas
}

const overlap = (a: View, b: View) => a[0] <= b[2] && a[2] >= b[0] && a[1] <= b[3] && a[3] >= b[1]

/** Whether the line from `a` to `b` touches the view, by cutting it at each side in turn. */
function crosses([ax, ay]: number[], [bx, by]: number[], [west, south, east, north]: View): boolean {
  let from = 0
  let to = 1
  const sides = [
    [ax - bx, ax - west],
    [bx - ax, east - ax],
    [ay - by, ay - south],
    [by - ay, north - ay]
  ]
  for (const [towards, room] of sides) {
    if (towards === 0 && room < 0) return false
    if (towards < 0) from = Math.max(from, room / towards)
    if (towards > 0) to = Math.min(to, room / towards)
  }
  return from <= to
}

/** Holes count as outside, since a point in one lies in two rings. */
function holds(rings: Ring[], x: number, y: number): boolean {
  let inside = false
  for (const ring of rings) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [ax, ay] = ring[i]
      const [bx, by] = ring[j]
      if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) inside = !inside
    }
  }
  return inside
}

const reaches = (rings: Ring[], view: View) =>
  holds(rings, view[0], view[1]) ||
  rings.some((ring) => ring.some((point, i) => i > 0 && crosses(ring[i - 1], point, view)))

/** The credits of the areas drawn in a view at a tile zoom, each once. */
export function creditsInView(areas: Area[], zoom: number, view: View): Credit[] {
  // Past the date line the map counts longitudes on.
  const views = [-360, 0, 360].map((turn): View => [view[0] + turn, view[1], view[2] + turn, view[3]])
  const credits = new Map<string, Credit>()
  for (const { label, url, minZoom, maxZoom, bounds, polygons } of areas) {
    if (zoom < minZoom || zoom > maxZoom || credits.has(label)) continue
    const shows = (part: View) => overlap(part, bounds) && (!polygons || polygons.some((rings) => reaches(rings, part)))
    if (!views.some(shows)) continue
    const link = typeof url === "string" ? URL.parse(url) : null
    credits.set(label, { label, ...(link?.protocol === "https:" && { url: link.href }) })
  }
  return [...credits.values()]
}
