/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { Backups } from "../api/backups.ts"
import { whenText } from "../components/features/backups/backupText.ts"
import type { SectionHead } from "../components/features/settings/SettingsHead.tsx"
import { ErrorMessage } from "../components/ui/ErrorMessage.tsx"
import { Row, Rows } from "../components/ui/Rows.tsx"
import { type Load, useFresh } from "../hooks/useLoad.ts"
import { sizeText } from "../utils/sizeText.ts"

type Props = { version: string; head: SectionHead; backups: Load<Backups | null> }

/** The version that runs and the server's own numbers, which come with the backups. */
export function UpdatesTab({ version, head, backups }: Props) {
  const { data, failed, reload } = backups
  useFresh(backups)
  const update = data?.files.find(
    (file) => "kind" in file && file.kind === "before-update" && file.updateTo === version
  )

  return (
    <>
      {head()}
      <h2 className="settings-lead">Version {version} is running</h2>
      {failed && <ErrorMessage onRetry={reload}>Loading the server's numbers didn't work.</ErrorMessage>}
      {data && (
        <Rows label="This server">
          {update && <Row label="Updated">{whenText(update.createdAt)}</Row>}
          {update && <Row label="Backup before the update">{sizeText(update.bytes)}</Row>}
          <Row label="Running since">{whenText(data.server.startedAt)}</Row>
          <Row label="Memory">{sizeText(data.server.memory)}</Row>
          <Row label="Database">{sizeText(data.server.database)}</Row>
        </Rows>
      )}
    </>
  )
}
