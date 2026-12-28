/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { readBackups } from "../api/backups.ts"
import { listDevices, listLiveLinks } from "../api/devices.ts"
import { readStorage, readTrash } from "../api/history.ts"
import { readMap } from "../api/map.ts"
import { listUsers } from "../api/users.ts"
import { useLoad } from "./useLoad.ts"

const notForUsers = () => Promise.resolve(null)

/** What the settings menu and its sections both show, so a change in a section is in the menu too. */
export function useSettingsData(admin: boolean) {
  return {
    devices: useLoad(listDevices),
    links: useLoad(listLiveLinks),
    storage: useLoad(readStorage),
    trash: useLoad(readTrash),
    users: useLoad(admin ? listUsers : notForUsers),
    map: useLoad(admin ? readMap : notForUsers),
    backups: useLoad(admin ? readBackups : notForUsers)
  }
}

export type SettingsData = ReturnType<typeof useSettingsData>
