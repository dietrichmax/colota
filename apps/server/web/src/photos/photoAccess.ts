/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { type ImmichKey, readImmich } from "../api/immich.ts"
import { type PhotoChoices, readPhotoChoices } from "./photoChoices.ts"
import { readPhotoList } from "./photoList.ts"

/** The user's key for Immich and the address the browser opens Immich at, null when an admin gave none. */
export type PhotoSource = ImmichKey & { openAddress: string | null }

export type PhotoAccess = { source: PhotoSource; choices: PhotoChoices }

/**
 * What it takes to show photos, null when the server or the user isn't connected. It fails without the choices, so no
 * hidden photo shows.
 */
export async function readPhotoAccess(recoveryKey: Uint8Array): Promise<PhotoAccess | null> {
  const immich = await readImmich()
  if (!immich) return null
  const { key } = await readPhotoList(recoveryKey)
  if (!key) return null
  const { connection, openAddress } = immich
  return { source: { key, connection, openAddress }, choices: await readPhotoChoices(recoveryKey) }
}
