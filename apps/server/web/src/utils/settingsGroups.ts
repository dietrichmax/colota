/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { SettingsTab } from "./route.ts"

export type SettingsGroup = { label: string; tabs: SettingsTab[] }

const PERSONAL: SettingsTab[] = ["account", "phones", "live-links", "photos", "storage", "transfer", "trash"]

const ADMINISTRATION: SettingsGroup = {
  label: "Administration",
  tabs: ["users", "map", "immich", "backups", "updates"]
}

/** The sections a role sees, as the settings menu groups them. Photos needs the Immich an admin connects. */
export function settingsGroups(admin: boolean, immich: boolean): SettingsGroup[] {
  const personal = { label: "Personal", tabs: PERSONAL.filter((tab) => tab !== "photos" || immich) }
  return admin ? [personal, ADMINISTRATION] : [personal]
}
