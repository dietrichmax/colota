/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { failure } from "../errors.ts"

/** A photo of the key's user. `takenAt` is the camera's local clock read as UTC seconds, since many name no time zone. */
export type Photo = { id: string; takenAt: number; latitude?: number; longitude?: number; camera: boolean }

type Asset = {
  id: string
  ownerId: string
  localDateTime: string
  exifInfo?: { latitude: number | null; longitude: number | null; make: string | null; model: string | null }
}
type SearchPage = { assets: { items: Asset[]; nextCursor: string | null } }

const DAY_MS = 86_400_000
const PAGE_SIZE = 1000
const TIMEOUT_MS = 30_000
// A picture of any other type, such as an SVG, could run scripts in the browser.
const IMAGE_TYPE = /^image\/(jpeg|webp|png|avif|gif)$/

/**
 * One request to Immich. A refused key or missing permission is 403 with the reason, a photo it doesn't have 404 and
 * everything else 502. A redirect is refused too, since following one would hand the key to another address.
 */
async function ask(
  address: string,
  path: string,
  { key, body, signal = AbortSignal.timeout(TIMEOUT_MS) }: { key?: string; body?: object; signal?: AbortSignal }
): Promise<Response> {
  const response = await fetch(`${address}/api${path}`, {
    method: body ? "POST" : "GET",
    headers: { ...(key && { "x-api-key": key }), ...(body && { "content-type": "application/json" }) },
    body: body && JSON.stringify(body),
    redirect: "manual",
    signal
  }).catch((error) => {
    const code = error.cause?.code
    throw failure(502, `Immich didn't answer${code ? ` (${code})` : ""}`)
  })
  if (response.ok) return response
  await response.body?.cancel()
  if (response.status === 401) throw failure(403, "Immich doesn't accept this API key")
  if (response.status === 403) throw failure(403, "This API key lacks a permission")
  // Immich answers 400 for a photo that was deleted.
  const gone = response.status === 400 || response.status === 404
  throw failure(gone ? 404 : 502, `Immich answered with status ${response.status}`)
}

/** The body as JSON; one that isn't Immich's, such as a proxy's page, counts as no answer. */
async function json<T>(response: Response, valid: (body: T | null) => boolean | undefined): Promise<T> {
  const body = (await response.json().catch(() => null)) as T | null
  if (!valid(body)) throw failure(502, "Immich's answer can't be read")
  return body!
}

/** Major and minor of the Immich at the address, which it tells without a key. */
export async function immichVersion(address: string): Promise<{ major: number; minor: number }> {
  return json<{ major: number; minor: number }>(
    await ask(address, "/server/version", {}),
    (body) => Number.isInteger(body?.major) && Number.isInteger(body?.minor)
  )
}

/** What the key may do and whose it is; `email` is null when it may not read that. */
export async function immichAccount(
  address: string,
  key: string
): Promise<{ email: string | null; permissions: string[] }> {
  const { permissions } = await json<{ permissions: string[] }>(await ask(address, "/api-keys/me", { key }), (body) =>
    Array.isArray(body?.permissions)
  )
  const readsUser = permissions.includes("all") || permissions.includes("user.read")
  if (!readsUser) return { email: null, permissions }
  const { email } = await immichUser(address, key)
  return { email, permissions }
}

const immichUser = async (address: string, key: string, signal?: AbortSignal) =>
  json<{ id: string; email: string }>(await ask(address, "/users/me", { key, signal }), (body) => Boolean(body?.id))

/**
 * The user's own photos of a month, such as `2026-12`, and of the day before and after it: Immich searches by UTC, up to
 * 14 hours off the local clock. Videos and photos that are archived, locked or in the trash don't come.
 */
export async function immichPhotos(address: string, key: string, month: string): Promise<Photo[]> {
  const first = new Date(`${month}-01T00:00:00Z`)
  const next = Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1)
  const filter = {
    takenAt: { gte: new Date(first.getTime() - DAY_MS).toISOString(), lt: new Date(next + DAY_MS).toISOString() },
    visibility: { eq: "timeline" },
    type: { eq: "IMAGE" },
    trashedAt: { eq: null }
  }
  const orderBy = { field: "localDateTime", direction: "asc" }
  // One time limit for all pages, in case Immich never stops returning a next one.
  const signal = AbortSignal.timeout(2 * TIMEOUT_MS)
  const { id: user } = await immichUser(address, key, signal)
  const photos: Photo[] = []
  let cursor: string | null = null
  do {
    const body: object = { filter, withExif: true, size: PAGE_SIZE, orderBy, ...(cursor && { cursor }) }
    const page: Response = await ask(address, "/search/metadata", { key, body, signal })
    const { assets } = await json<SearchPage>(page, (body) => Array.isArray(body?.assets?.items))
    // The search also returns what a partner shares.
    for (const asset of assets.items) if (asset.ownerId === user) photos.push(photoOf(asset))
    cursor = assets.nextCursor
  } while (cursor)
  return photos
}

function photoOf({ id, localDateTime, exifInfo }: Asset): Photo {
  const { latitude, longitude, make, model } = exifInfo ?? {}
  return {
    id,
    takenAt: Math.floor(Date.parse(localDateTime) / 1000),
    ...(typeof latitude === "number" && typeof longitude === "number" && { latitude, longitude }),
    camera: Boolean(make || model)
  }
}

/** Immich's smaller copy of a photo, passed on as it arrives. */
export async function immichImage(
  address: string,
  key: string,
  id: string,
  size: "thumbnail" | "preview"
): Promise<{ type: string; image: ReadableStream }> {
  const response = await ask(address, `/assets/${id}/thumbnail?size=${size}`, { key })
  const type = response.headers.get("content-type")?.split(";")[0] ?? ""
  if (!response.body || !IMAGE_TYPE.test(type)) {
    await response.body?.cancel()
    throw failure(502, "Immich answered with something other than a picture")
  }
  return { type, image: response.body }
}
