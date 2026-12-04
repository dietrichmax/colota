/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { useState } from "react"
import { type Device, removeDevice } from "../api.ts"
import { loginKey } from "../password/index.ts"
import { passwordMessage } from "../passwordMessage.ts"
import { withLoginKey } from "../signIn.ts"
import { Button } from "./Button.tsx"
import { PasswordForm } from "./PasswordForm.tsx"
import { dayOf } from "./dates.ts"
import { Row, Rows } from "./Rows.tsx"
import "./PhoneList.css"

const seen = (device: Device) =>
  device.lastUsedAt
    ? `last seen ${new Date(device.lastUsedAt).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}`
    : "not connected yet"

type Props = { email: string; devices: Device[]; onRemoved: () => void }

export function PhoneList({ email, devices, onRemoved }: Props) {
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
    <Rows label="Phones" titled>
      {devices.length === 0 && <Row label="No phone is paired yet." />}
      {devices.map((device) => (
        <div key={device.id} className="row phone-row">
          <div className="phone-row-head">
            <span className="phone-text">
              <span>{device.name}</span>
              <span>
                {device.recording && "Records your history · "}Paired {dayOf(device.createdAt)} · {seen(device)}
              </span>
            </span>
            {removing !== device.id && (
              <Button variant="outlined" aria-label={`Remove ${device.name}`} onClick={() => setRemoving(device.id)}>
                Remove
              </Button>
            )}
          </div>
          {removing === device.id && (
            <>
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
            </>
          )}
        </div>
      ))}
    </Rows>
  )
}
