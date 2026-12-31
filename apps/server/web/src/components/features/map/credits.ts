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
type Area = Credit & { minZoom: number; maxZoom: number; bounds: View }

const isView = (value: unknown): value is View =>
  Array.isArray(value) && value.length === 4 && value.every(Number.isFinite) && value[0] <= value[2]

/** The areas of a credits file, or null when one of them can't be read, so that no credit goes missing. */
export function creditAreas(file: any): Area[] | null {
  if (!Array.isArray(file?.sources)) return null
  const areas: Area[] = []
  for (const source of file.sources) {
    const { label, url, minzoom, maxzoom, bounds } = source ?? {}
    if (typeof label !== "string" || !isView(bounds)) return null
    const link = typeof url === "string" ? URL.parse(url) : null
    areas.push({
      label,
      ...(link?.protocol === "https:" && { url: link.href }),
      minZoom: minzoom ?? 0,
      maxZoom: maxzoom ?? Infinity,
      bounds
    })
  }
  return areas
}

/** The credits of the areas in a view at a tile zoom, each once. */
export function creditsInView(areas: Area[], zoom: number, [west, south, east, north]: View): Credit[] {
  const credits = new Map<string, Credit>()
  for (const { label, url, minZoom, maxZoom, bounds } of areas) {
    // Past the date line the map counts longitudes on.
    const inView = [-360, 0, 360].some((turn) => west + turn <= bounds[2] && east + turn >= bounds[0])
    if (!inView || south > bounds[3] || north < bounds[1] || zoom < minZoom || zoom > maxZoom) continue
    if (!credits.has(label)) credits.set(label, { label, ...(url && { url }) })
  }
  return [...credits.values()]
}
