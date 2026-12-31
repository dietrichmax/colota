/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { Immich } from "../../../api/immich.ts"
import type { Me } from "../../../api/request.ts"
import type { SettingsData } from "../../../hooks/useSettingsData.ts"
import type { SettingsTab } from "../../../utils/route.ts"
import { sizeText } from "../../../utils/sizeText.ts"
import { rowWhenText, newestBackup } from "../backups/backupText.ts"
import { entriesText } from "../history/trashText.ts"
import { basemapHost } from "../map/basemapHost.ts"

/** Undefined for users who aren't admins while there is no address for opening it. */
function hostOf({ address, openAddress }: Immich) {
  const shown = openAddress ?? address
  return shown && new URL(shown).host
}

/** What Settings has loaded; a part has no `data` until it is there, and the admins' parts null for others. */
type Loaded = { [Part in keyof SettingsData]?: Pick<SettingsData[Part], "data"> }

/** The value the menu shows beside each section. */
export function settingsValues(me: Me, loaded: Loaded, now = Date.now()): Partial<Record<SettingsTab, string>> {
  const devices = loaded.devices?.data
  const links = loaded.links?.data
  const storage = loaded.storage?.data
  const trash = loaded.trash?.data
  const map = loaded.map?.data
  const photos = loaded.photos?.data
  const immich = loaded.immich?.data
  const backups = loaded.backups?.data
  const newest = newestBackup(backups?.files ?? [])
  const newVersion = loaded.updates?.data?.newest?.version
  return {
    account: me.email,
    phones: devices && (devices.length > 1 ? devices.length.toLocaleString() : (devices[0]?.name ?? "none")),
    "live-links": links && (links.length === 0 ? "none" : `${links.length} active`),
    photos: photos ? (photos.key ? "Immich connected" : "not connected") : undefined,
    storage: storage && `${sizeText(storage.used)} of ${sizeText(storage.limit)}`,
    trash: trash && (trash.length === 0 ? "empty" : entriesText(trash.length)),
    users: loaded.users?.data?.length.toLocaleString(),
    map: map ? basemapHost(map.map) : undefined,
    immich: immich === undefined ? undefined : immich ? hostOf(immich) : "not connected",
    backups: newest && rowWhenText(newest.createdAt, now),
    updates: newVersion ? `${newVersion} is out` : me.version
  }
}
