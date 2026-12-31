/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { useCallback } from "react"
import { readBackups } from "../api/backups.ts"
import { listDevices, listLiveLinks } from "../api/devices.ts"
import { readStorage, readTrash } from "../api/history.ts"
import { readImmich } from "../api/immich.ts"
import { readMap } from "../api/map.ts"
import { readUpdates } from "../api/updates.ts"
import { listUsers } from "../api/users.ts"
import { readPhotoList } from "../photos/photoList.ts"
import { useLoad } from "./useLoad.ts"

const notForUsers = () => Promise.resolve(null)

/**
 * What the settings menu and its sections both show, so a change in a section is in the menu too. `photos` is null while
 * the history is locked and without Immich.
 */
export function useSettingsData(admin: boolean, recoveryKey: Uint8Array | null) {
  const immich = useLoad(readImmich)
  // A change of Immich's address deletes the list, so it is read again then. The list keeps the `connection` read
  // before it, so its key is never sent to an Immich an admin connected since.
  const connection = immich.data?.connection
  const photos = useLoad(
    useCallback(
      async () => (connection && recoveryKey ? { ...(await readPhotoList(recoveryKey)), connection } : null),
      [connection, recoveryKey]
    )
  )
  return {
    immich,
    // Hides the API key as soon as the history is locked, before the new read is back.
    photos: { ...photos, data: recoveryKey ? photos.data : null },
    devices: useLoad(listDevices),
    links: useLoad(listLiveLinks),
    storage: useLoad(readStorage),
    trash: useLoad(readTrash),
    users: useLoad(admin ? listUsers : notForUsers),
    map: useLoad(admin ? readMap : notForUsers),
    backups: useLoad(admin ? readBackups : notForUsers),
    updates: useLoad(admin ? readUpdates : notForUsers)
  }
}

export type SettingsData = ReturnType<typeof useSettingsData>
