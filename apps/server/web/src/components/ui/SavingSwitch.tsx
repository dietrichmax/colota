/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { useEffect, useState } from "react"
import { ErrorMessage } from "./ErrorMessage.tsx"
import { Switch } from "./Switch.tsx"

type Props = {
  label: string
  hint?: string
  on: boolean
  disabled?: boolean
  /** False when saving failed. */
  save: (on: boolean) => Promise<boolean>
  onSaved: () => void
}

/** A `Switch` that saves at once and goes back with a message when that fails. */
export function SavingSwitch({ label, hint, on, disabled, save, onSaved }: Props) {
  const [shown, setShown] = useState(on)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  useEffect(() => setShown(on), [on])

  // Clicks while saving are ignored rather than disabling the switch, which would drop the keyboard focus.
  async function change(next: boolean) {
    if (busy) return
    setBusy(true)
    setShown(next)
    setFailed(false)
    const saved = await save(next)
    setBusy(false)
    if (saved) return onSaved()
    setShown(!next)
    setFailed(true)
  }

  return (
    <>
      <Switch
        label={label}
        hint={hint}
        checked={shown}
        disabled={disabled}
        onChange={(event) => change(event.target.checked)}
      />
      {failed && <ErrorMessage>Saving didn't work. Try again.</ErrorMessage>}
    </>
  )
}
