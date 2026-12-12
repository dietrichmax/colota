/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { type ReactNode, useState } from "react"
import { type Device, removeDevice } from "../../../api.ts"
import { loginKey } from "../../../password/index.ts"
import { passwordMessage } from "../../../passwordMessage.ts"
import { withLoginKey } from "../../../signIn.ts"
import { phoneStatus } from "./accessText.ts"
import { Button } from "../../ui/Button.tsx"
import { PhoneIcon } from "../../ui/icons.tsx"
import { ListRow } from "../../ui/ListRow.tsx"
import { PasswordForm } from "../../ui/PasswordForm.tsx"
import { Row, Rows } from "../../ui/Rows.tsx"
import "./PhoneList.css"

type Props = { email: string; devices: Device[]; onRemoved: () => void; action?: ReactNode }

export function PhoneList({ email, devices, onRemoved, action }: Props) {
  const [removing, setRemoving] = useState<string | null>(null)

  async function remove(device: Device, password: string): Promise<string | null> {
    const result = await withLoginKey(email, password, loginKey, (key) => removeDevice(device.id, key))
    if (result.kind === "ok") {
      setRemoving(null)
      onRemoved()
      return null
    }
    return passwordMessage(result, "Removing the phone")
  }

  return (
    <Rows
      label="Devices"
      titled
      action={action}
      footer={
        devices.length > 0 && "Lost a phone? Remove it here, so it can't send or read any more. Its history stays."
      }
    >
      {devices.length === 0 && <Row label="No phone is paired yet." />}
      {devices.map((device) => (
        <ListRow
          key={device.id}
          icon={<PhoneIcon />}
          title={device.name}
          status={phoneStatus(device)}
          dot={device.recording}
          actions={
            removing !== device.id && (
              <Button variant="plain" aria-label={`Remove ${device.name}`} onClick={() => setRemoving(device.id)}>
                Remove
              </Button>
            )
          }
        >
          {removing === device.id && (
            <div className="phone-remove">
              <p className="card-text">
                After removal, {device.name} can't send or read. Its history stays.{" "}
                {device.recording &&
                  "This phone records your history. Removing it stops recording until you set up a phone with your recovery words. "}
                Enter your password to remove it.
              </p>
              <PasswordForm
                email={email}
                submit="Remove"
                busy="Removing…"
                onSubmit={(password) => remove(device, password)}
                onCancel={() => setRemoving(null)}
                danger
              />
            </div>
          )}
        </ListRow>
      ))}
    </Rows>
  )
}
