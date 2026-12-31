/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { accepted, getJson, kindOf, type Limited, refusal, sendForDialog, sendJson } from "./request.ts"

/** `elevation` lets browsers load elevation data from maps.mxd.codes beside it. */
export type Basemap = { style: string; dark: string | null; attribution: string; elevation: boolean }

/** A map a browser can show in place of the basemap: raster tiles, or a MapLibre style, which ignores the zooms. */
export type MapLayer = {
  id: string
  type: "raster" | "style"
  name: string
  url: string
  attribution: string
  minZoom: number
  maxZoom: number
}

/** What admins set for everyone on the server; without a `map` of theirs maps.mxd.codes is the basemap. */
export type MapSource = { map: Basemap | null; layers: MapLayer[] }

export const readMap = () =>
  getJson<MapSource>("/api/map", (body) => typeof body?.map === "object" && Array.isArray(body.layers))

export type MapStoreResult = { kind: "ok" } | { kind: "refused"; message: string } | Limited | { kind: "failed" }

/** Admins only; an empty style brings maps.mxd.codes back. */
export const storeBasemap = (map: { style: string; dark: string; attribution: string; elevation: boolean }) =>
  storeMap("PUT", "/api/map", map)

/** Admins only; without an `id` the layer is a new one. */
export const storeMapLayer = (id: string | null, layer: Omit<MapLayer, "id">) =>
  id === null ? storeMap("POST", "/api/map/layers", layer) : storeMap("PUT", `/api/map/layers/${id}`, layer)

/** `refused` carries the server's reason. */
async function storeMap(method: "PUT" | "POST", url: string, body: object): Promise<MapStoreResult> {
  const res = await sendJson(url, body, method)
  if (res?.ok) return { kind: "ok" }
  if (res?.status === 400 || res?.status === 404) {
    const { problem } = await refusal(`${method} /api/map`, res)
    if (problem.detail) return { kind: "refused", message: problem.detail }
  }
  return kindOf<never>(res)
}

export async function deleteMapLayer(id: string): Promise<void> {
  await accepted("DELETE /api/map/layers/:id", await sendForDialog(`/api/map/layers/${id}`, { method: "DELETE" }))
}
