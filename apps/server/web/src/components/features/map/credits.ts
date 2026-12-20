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
