/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { type Device, setMailWhenSilent } from "../../../api/devices.ts"
import { SavingSwitch } from "../../ui/SavingSwitch.tsx"

type Props = { device: Device; sendsMail: boolean; onSaved: () => void }

/** Whether the owner hears by email once this phone sends nothing for 24 hours; only offered when the server mails. */
export function SilenceMail({ device, sendsMail, onSaved }: Props) {
  return (
    <SavingSwitch
      label="Email me if this phone sends nothing for 24 hours"
      hint={sendsMail ? undefined : "This server has no email set up."}
      on={device.mailWhenSilent}
      disabled={!sendsMail && !device.mailWhenSilent}
      save={(on) => setMailWhenSilent(device.id, on)}
      onSaved={onSaved}
    />
  )
}
