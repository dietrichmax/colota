/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { SettingsTab } from "./route.ts"

type Group = { label: string; tabs: SettingsTab[] }

const PERSONAL: Group = {
  label: "Personal",
  tabs: ["account", "phones", "live-links", "storage", "transfer", "trash"]
}

const ADMINISTRATION: Group = { label: "Administration", tabs: ["users", "map", "backups", "updates"] }

/** The sections a role sees, as the settings menu groups them. */
export const settingsGroups = (admin: boolean): Group[] => (admin ? [PERSONAL, ADMINISTRATION] : [PERSONAL])
