/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { existsSync, readdirSync, readFileSync } from "node:fs"
import { extname, join, relative, sep } from "node:path"
import { brotliCompressSync, gzipSync } from "node:zlib"
import type { Basemap } from "./mapSource.ts"

const TYPES: Record<string, { type: string; compress: boolean }> = {
  ".html": { type: "text/html; charset=utf-8", compress: true },
  ".js": { type: "text/javascript; charset=utf-8", compress: true },
  ".css": { type: "text/css; charset=utf-8", compress: true },
  ".svg": { type: "image/svg+xml", compress: true },
  ".json": { type: "application/json", compress: true },
  ".txt": { type: "text/plain; charset=utf-8", compress: true },
  ".webmanifest": { type: "application/manifest+json", compress: true },
  ".png": { type: "image/png", compress: false },
  ".ico": { type: "image/x-icon", compress: false },
  ".woff2": { type: "font/woff2", compress: false }
}

export type WebFile = { type: string; raw: Buffer; br?: Buffer; gzip?: Buffer }
export type WebFiles = Map<string, WebFile>

/** The built web UI, read once at start: the server answers only for the files it found here. */
export function loadWeb(dir: string): WebFiles | undefined {
  if (!existsSync(join(dir, "index.html"))) return undefined
  const files: WebFiles = new Map()
  for (const entry of readdirSync(dir, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue
    const path = join(entry.parentPath, entry.name)
    const kind = TYPES[extname(entry.name)]
    if (!kind) throw new Error(`The web UI has a file of an unknown type: ${relative(dir, path)}`)
    const url = "/" + relative(dir, path).split(sep).join("/")
    files.set(url === "/index.html" ? "/" : url, webFile(kind, readFileSync(path)))
  }
  return files
}

const webFile = (kind: { type: string; compress: boolean }, raw: Buffer): WebFile => ({
  type: kind.type,
  raw,
  ...(kind.compress && { br: brotliCompressSync(raw), gzip: gzipSync(raw, { level: 9 }) })
})

const attribute = (value: string) =>
  value.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")

/**
 * The page with the admins' basemap in its head, where the browser reads it before a map loads. Anyone can load the
 * page, so it names no layer: a layer's address can carry a key.
 */
export function withBasemap(html: string, map: Basemap | null): WebFile {
  const tag = `<meta name="colota-map" content="${attribute(JSON.stringify(map))}">`
  return webFile(TYPES[".html"], Buffer.from(html.replace("</head>", () => `${tag}</head>`)))
}
