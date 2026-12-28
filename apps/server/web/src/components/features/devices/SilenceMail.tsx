/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { useEffect, useState } from "react"
import { type Device, setMailWhenSilent } from "../../../api/devices.ts"
import { Switch } from "../../ui/Switch.tsx"
import { ErrorMessage } from "../../ui/ErrorMessage.tsx"

type Props = { device: Device; sendsMail: boolean; onSaved: () => void }

/** Whether the owner hears by email once this phone sends nothing for 24 hours; only offered when the server mails. */
export function SilenceMail({ device, sendsMail, onSaved }: Props) {
  const [on, setOn] = useState(device.mailWhenSilent)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  useEffect(() => setOn(device.mailWhenSilent), [device.mailWhenSilent])

  // Clicks while saving are ignored rather than disabling the switch, which would drop the keyboard focus.
  async function change(next: boolean) {
    if (busy) return
    setBusy(true)
    setOn(next)
    setFailed(false)
    const saved = await setMailWhenSilent(device.id, next)
    setBusy(false)
    if (saved) return onSaved()
    setOn(!next)
    setFailed(true)
  }

  return (
    <>
      <Switch
        label="Email me if this phone sends nothing for 24 hours"
        hint={sendsMail ? undefined : "This server has no email set up."}
        checked={on}
        disabled={!sendsMail && !on}
        onChange={(event) => change(event.target.checked)}
      />
      {failed && <ErrorMessage>Saving didn't work. Try again.</ErrorMessage>}
    </>
  )
}
