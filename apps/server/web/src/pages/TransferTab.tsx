/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { ExportHistoryCard } from "../components/features/history/ExportHistoryCard.tsx"
import type { SectionHead } from "../components/features/settings/SettingsHead.tsx"
import { Button } from "../components/ui/Button.tsx"
import { Card } from "../components/ui/Card.tsx"

type Props = { head: SectionHead; recoveryKey: Uint8Array | null; onUnlock: () => void; onImport: () => void }

export function TransferTab({ head, recoveryKey, onUnlock, onImport }: Props) {
  return (
    <>
      {head()}
      <ExportHistoryCard recoveryKey={recoveryKey} onUnlock={onUnlock} />
      <Card>
        <h2>Import</h2>
        <p className="card-text">
          Reads another app's account export and encrypts it in this browser. Google Timeline, GPX, GeoJSON, KML and CSV
          files go in through the Colota app.
        </p>
        <div className="actions">
          <Button variant="secondary" onClick={onImport}>
            Import from another app
          </Button>
        </div>
      </Card>
    </>
  )
}
