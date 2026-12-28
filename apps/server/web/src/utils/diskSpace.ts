/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { DiskSpace } from "../api/history.ts"

/** From this share on a bar warns. */
const NEARLY_FULL = 0.9

export const isNearlyFull = ({ used, total }: DiskSpace) => used >= total * NEARLY_FULL

/** What stops once a disk is full, else what the server disk is. The server can't tell where its database lies. */
export function diskNote(server: DiskSpace | null, backups: DiskSpace | null): string {
  const warnings: string[] = []
  if (server && isNearlyFull(server)) {
    warnings.push(
      "If the database is on the server disk, phones can't upload once it's full. They keep their points until there is room."
    )
  }
  if (backups && isNearlyFull(backups)) warnings.push("New backups fail when they no longer fit on the backup disk.")
  return warnings.join(" ") || "The server disk is the one Colota Server runs on, usually with its database."
}
