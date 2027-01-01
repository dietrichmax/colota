/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { useState } from "react"
import type { Device } from "../../../api/devices.ts"
import { usePairingCode } from "../../../hooks/usePairingCode.ts"
import { Button } from "../../ui/Button.tsx"
import { Card } from "../../ui/Card.tsx"
import { ErrorMessage } from "../../ui/ErrorMessage.tsx"
import { focusTitle } from "../settings/SettingsHead.tsx"
import { PairingCard } from "./PairingCard.tsx"

type Props = { onClose: () => void }

/** Shows a code and waits for the phone. The caller shows it only where a phone can connect. */
export function AddPhone({ onClose }: Props) {
  const { state, create } = usePairingCode()
  const [paired, setPaired] = useState<Device | null>(null)

  function newCode() {
    void create()
    // The button goes with the old code.
    focusTitle()
  }

  if (paired) {
    return (
      <Card tight>
        <h2>Paired</h2>
        <p role="status">{paired.name} is paired.</p>
        <div className="actions">
          <Button onClick={onClose}>Done</Button>
        </div>
      </Card>
    )
  }
  if (state.kind === "code") {
    return <PairingCard link={state.link} waiting={state.waiting} onPaired={setPaired} onNewCode={newCode} />
  }
  if (state.kind === "failed") return <ErrorMessage onRetry={create}>{state.message}</ErrorMessage>
  return <p role="status">Creating the code…</p>
}
