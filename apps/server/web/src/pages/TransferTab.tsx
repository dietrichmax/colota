/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { Button } from "../components/ui/Button.tsx"
import { Card } from "../components/ui/Card.tsx"

export function TransferTab({ onImport }: { onImport: () => void }) {
  return (
    <Card>
      <h2>Import from another app</h2>
      <p className="card-text">
        Dawarich's account export, read and encrypted in this browser. Files from other apps go in through the Colota
        app.
      </p>
      <div className="actions">
        <Button onClick={onImport}>Import</Button>
      </div>
    </Card>
  )
}
