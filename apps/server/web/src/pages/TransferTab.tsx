/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { ExportHistoryCard } from "../components/features/history/ExportHistoryCard.tsx"
import { Button } from "../components/ui/Button.tsx"
import { Card } from "../components/ui/Card.tsx"

type Props = { recoveryKey: Uint8Array | null; onUnlock: () => void; onImport: () => void }

export function TransferTab({ recoveryKey, onUnlock, onImport }: Props) {
  return (
    <>
      <ExportHistoryCard recoveryKey={recoveryKey} onUnlock={onUnlock} />
      <Card>
        <h2>Import from another app</h2>
        <p className="card-text">
          Dawarich's account export, read and encrypted in this browser. Files from other apps go in through the Colota
          app.
        </p>
        <div className="actions">
          <Button variant="plain" onClick={onImport}>
            Import
          </Button>
        </div>
      </Card>
    </>
  )
}
