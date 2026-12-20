/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { SettingsTab } from "./route.ts"

/** `titled` shows the label over the group; without it only a screen reader reads it. */
type Group = { label: string; titled: boolean; tabs: SettingsTab[] }

const PERSONAL: Group = {
  label: "Personal",
  titled: true,
  tabs: ["account", "devices", "storage", "transfer", "trash"]
}

/** The sections a role sees, as the settings list groups them. Without the admin role, backups holds only the version. */
export const settingsGroups = (admin: boolean): Group[] => [
  PERSONAL,
  admin
    ? { label: "Server administration", titled: true, tabs: ["users", "map", "backups"] }
    : { label: "This server", titled: false, tabs: ["backups"] }
]
