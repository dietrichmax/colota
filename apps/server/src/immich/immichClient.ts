/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { failure } from "../errors.ts"

/** A photo of the key's user. `takenAt` is the camera's local time read as UTC seconds, as many store no time zone. */
export type Photo = { id: string; takenAt: number; latitude?: number; longitude?: number; camera: boolean }

type Asset = {
  id: string
  ownerId: string
  type: string
  visibility: string
  isTrashed: boolean
  thumbhash?: string | null
  localDateTime: string
  exifInfo?: { latitude: number | null; longitude: number | null; make: string | null; model: string | null }
}
type SearchPage = { assets: { items: Asset[]; nextCursor: string | null } }

const DAY_MS = 86_400_000
const PAGE_SIZE = 1000
// 100,000 photos in one month, more than a real library has.
const MAX_PAGES = 100
// A full page is much smaller, so this only cuts off an answer that isn't Immich's.
const MAX_JSON_BYTES = 16 * 1024 * 1024
/** Immich's IDs are UUIDs. The browser puts the ID into a request's path, so a photo with any other ID is dropped. */
export const PHOTO_ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/
const TIMEOUT_MS = 30_000
// A picture of any other type, such as an SVG, could run scripts in the browser.
const IMAGE_TYPE = /^image\/(jpeg|webp|png|avif|gif)$/

type Asked = {
  key?: string
  body?: object
  /** Sent in place of `body` as it arrives, so it is never in memory whole. */
  stream?: { type: string; parts: AsyncIterable<Uint8Array> }
  signal?: AbortSignal
}

/**
 * One request to Immich. A refused key or missing permission is 403 with the reason, a photo it doesn't have 404, one
 * that is too large 413 and everything else 502. A redirect is refused too, since following one would hand the key to
 * another address.
 */
export async function ask(
  address: string,
  path: string,
  { key, body, stream, signal = AbortSignal.timeout(TIMEOUT_MS) }: Asked
): Promise<Response> {
  const type = stream?.type ?? (body && "application/json")
  const response = await fetch(`${address}/api${path}`, {
    method: type ? "POST" : "GET",
    headers: { ...(key && { "x-api-key": key }), ...(type && { "content-type": type }) },
    // Node takes an iterable here, which the browser's types don't know.
    body: (stream?.parts as unknown as BodyInit) ?? (body && JSON.stringify(body)),
    ...(stream && { duplex: "half" }),
    redirect: "manual",
    signal
  }).catch((error) => {
    // An upload that ended early, which isn't Immich's fault.
    if (error.cause?.statusCode) throw error.cause
    const code = error.cause?.code
    throw failure(502, `Immich didn't answer${code ? ` (${code})` : ""}`)
  })
  if (response.ok) return response
  await response.body?.cancel()
  if (response.status === 401) throw failure(403, "Immich doesn't accept this API key")
  if (response.status === 403) throw failure(403, "This API key is missing a permission")
  if (response.status === 413) throw failure(413, "The photo is too large for Immich")
  // Immich answers 400 for a photo that was deleted.
  const gone = response.status === 400 || response.status === 404
  throw failure(gone ? 404 : 502, `Immich answered with status ${response.status}`)
}

/** The body's text, read only up to `MAX_JSON_BYTES`, so an answer that never ends can't fill the memory. */
async function textOf(response: Response): Promise<string> {
  const parts: Uint8Array[] = []
  let size = 0
  for await (const part of response.body ?? []) {
    size += part.length
    if (size > MAX_JSON_BYTES) throw new Error("too long")
    parts.push(part)
  }
  return Buffer.concat(parts).toString()
}

/** The body as JSON. One that isn't JSON, such as a proxy's error page, or that `valid` refuses is a 502. */
export async function json<T>(response: Response, valid: (body: T | null) => boolean | undefined): Promise<T> {
  const body = await textOf(response)
    .then((text) => JSON.parse(text) as T)
    .catch(() => null)
  if (!valid(body)) throw failure(502, "Immich's answer can't be read")
  return body!
}

/** The version of the Immich at the address, which Immich answers without a key. */
export async function immichVersion(address: string): Promise<{ major: number; minor: number }> {
  return json<{ major: number; minor: number }>(
    await ask(address, "/server/version", {}),
    (body) => Number.isInteger(body?.major) && Number.isInteger(body?.minor)
  )
}

/** The key's permissions and its user's email, which is null when the key may not read the user. */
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
 * 14 hours off the local clock. Videos and photos that are archived, locked or in the trash are left out.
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
  for (let pages = 0; pages < MAX_PAGES; pages++) {
    const body: object = { filter, withExif: true, size: PAGE_SIZE, orderBy, ...(cursor && { cursor }) }
    const page: Response = await ask(address, "/search/metadata", { key, body, signal })
    const { assets } = await json<SearchPage>(
      page,
      (body) => Array.isArray(body?.assets?.items) && body.assets.items.length <= PAGE_SIZE
    )
    for (const asset of assets.items) if (shows(asset, user)) photos.push(photoOf(asset))
    cursor = assets.nextCursor
    if (!cursor) return photos
  }
  throw failure(502, "Immich returned too many pages")
}

/**
 * The search also returns what a partner shares, so the owner is checked here. The other checks repeat the
 * search filter, in case a later Immich version ignores part of it.
 */
const shows = (asset: Asset, user: string) =>
  asset.ownerId === user &&
  asset.type === "IMAGE" &&
  asset.visibility === "timeline" &&
  asset.isTrashed === false &&
  PHOTO_ID.test(asset.id)

function photoOf({ id, localDateTime, exifInfo }: Asset): Photo {
  const { latitude, longitude, make, model } = exifInfo ?? {}
  return {
    id,
    takenAt: Math.floor(Date.parse(localDateTime) / 1000),
    ...(typeof latitude === "number" && typeof longitude === "number" && { latitude, longitude }),
    camera: Boolean(make || model)
  }
}

/**
 * A photo that was just uploaded. `ready` says whether Immich has read its data and made its thumbnail, and `shows`
 * whether `immichPhotos` returns it, which it doesn't for one in the trash.
 */
export async function immichUploaded(
  address: string,
  key: string,
  id: string
): Promise<{ photo: Photo; ready: boolean; shows: boolean }> {
  const { id: user } = await immichUser(address, key)
  const asset = await json<Asset>(await ask(address, `/assets/${id}`, { key }), (body) =>
    Boolean(body?.id && Date.parse(body.localDateTime))
  )
  return { photo: photoOf(asset), ready: Boolean(asset.thumbhash), shows: shows(asset, user) }
}

/** Immich's smaller copy of a photo as its timeline shows it, with the user's edits, passed on as it arrives. */
export async function immichImage(
  address: string,
  key: string,
  id: string,
  size: "thumbnail" | "preview"
): Promise<{ type: string; image: ReadableStream }> {
  const response = await ask(address, `/assets/${id}/thumbnail?size=${size}&edited=true`, { key })
  const type = response.headers.get("content-type")?.split(";")[0] ?? ""
  if (!response.body || !IMAGE_TYPE.test(type)) {
    await response.body?.cancel()
    throw failure(502, "Immich answered with something other than a picture")
  }
  return { type, image: response.body }
}
