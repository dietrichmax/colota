/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { useId, useState } from "react"
import { type Device, removeDevice } from "../../../api.ts"
import { dayOf } from "../../../utils/dates.ts"
import { loginKey } from "../../../password/index.ts"
import { passwordMessage } from "../../../utils/passwordMessage.ts"
import { withLoginKey } from "../../../utils/signIn.ts"
import { contactText } from "./accessText.ts"
import { PhoneFacts } from "./PhoneFacts.tsx"
import { SilenceMail } from "./SilenceMail.tsx"
import { Button } from "../../ui/Button.tsx"
import { Card } from "../../ui/Card.tsx"
import { PasswordForm } from "../../ui/PasswordForm.tsx"
import "./PhoneDetail.css"

type Props = {
  email: string
  sendsMail: boolean
  device: Device
  recoveryKey: Uint8Array | null
  onUnlock: () => void
  onChanged: () => void
  onRemoved: () => void
}

/** The picked phone: what the server knows about it, its last point once unlocked, the silence mail and its removal. */
export function PhoneDetail({ email, sendsMail, device, recoveryKey, onUnlock, onChanged, onRemoved }: Props) {
  const [removing, setRemoving] = useState(false)
  const titleId = useId()
  const removeId = useId()

  async function remove(password: string): Promise<string | null> {
    const result = await withLoginKey(email, password, loginKey, (key) => removeDevice(device.id, key))
    if (result.kind === "ok") {
      onRemoved()
      return null
    }
    return passwordMessage(result, "Removing the phone")
  }

  function cancel() {
    setRemoving(false)
    requestAnimationFrame(() => document.getElementById(removeId)?.focus())
  }

  return (
    <Card aria-labelledby={titleId}>
      <div>
        <h2 id={titleId} className="phone-detail-name">
          {device.name}
        </h2>
        <p className="phone-detail-sub">Paired on {dayOf(device.createdAt)}</p>
      </div>
      <p className="phone-detail-state">
        {device.recording && <span className="phone-detail-chip">Recording</span>}
        {contactText(device)}
      </p>
      {device.recording && device.identity && device.lastDay !== null && (
        <PhoneFacts recoveryKey={recoveryKey} identity={device.identity} lastDay={device.lastDay} onUnlock={onUnlock} />
      )}
      <SilenceMail device={device} sendsMail={sendsMail} onSaved={onChanged} />
      {removing ? (
        <div className="phone-detail-remove">
          <p className="card-text">
            After removal, {device.name} can't send or read. Its history stays.{" "}
            {device.recording &&
              "This phone records your history. Removing it stops recording until you set up a phone with your recovery words. "}
            Enter your password to remove it.
          </p>
          <PasswordForm email={email} submit="Remove" busy="Removing…" onSubmit={remove} onCancel={cancel} danger />
        </div>
      ) : (
        <div className="actions">
          <Button id={removeId} variant="plain" onClick={() => setRemoving(true)}>
            Remove access
          </Button>
        </div>
      )}
    </Card>
  )
}
