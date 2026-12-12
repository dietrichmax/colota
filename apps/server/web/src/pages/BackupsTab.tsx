/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { ExportHistoryCard } from "../components/features/history/ExportHistoryCard.tsx"
import { Row, Rows } from "../components/ui/Rows.tsx"

type Props = { version: string; recoveryKey: Uint8Array | null; onUnlock: () => void }

/** The server's version and the export of the whole history; backups come in a later version. */
export function BackupsTab({ version, recoveryKey, onUnlock }: Props) {
  return (
    <>
      <Rows label="This server" titled>
        <Row label="Version">{version}</Row>
      </Rows>
      <ExportHistoryCard recoveryKey={recoveryKey} onUnlock={onUnlock} />
      <p className="subtitle">Backups come in a later version.</p>
    </>
  )
}
