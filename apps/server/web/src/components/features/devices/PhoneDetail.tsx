/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { useId, useState } from "react"
import { type Device, removeDevice } from "../../../api.ts"
import { type OpenedStatus, readable } from "../../../history/deviceStatus.ts"
import { loginKey } from "../../../password/index.ts"
import { passwordMessage } from "../../../utils/passwordMessage.ts"
import { withLoginKey } from "../../../utils/signIn.ts"
import { contactText } from "./accessText.ts"
import { PhoneFacts } from "./PhoneFacts.tsx"
import { SilenceMail } from "./SilenceMail.tsx"
import { StatusFacts } from "./StatusFacts.tsx"
import { diagnosticsText, isSilent, phoneLine, problemsOf } from "./statusText.ts"
import { StatusWarning } from "./StatusWarning.tsx"
import { Button } from "../../ui/Button.tsx"
import { Card } from "../../ui/Card.tsx"
import { CopyButton } from "../../ui/CopyButton.tsx"
import { ErrorMessage } from "../../ui/ErrorMessage.tsx"
import { PasswordForm } from "../../ui/PasswordForm.tsx"
import "./PhoneDetail.css"

type Props = {
  email: string
  sendsMail: boolean
  version: string
  device: Device
  /** Undefined while locked, while it opens and when the phone never sent one. */
  status: OpenedStatus | undefined
  recoveryKey: Uint8Array | null
  onUnlock: () => void
  onChanged: () => void
  onRemoved: () => void
}

/**
 * The picked phone: what the server knows about it, once unlocked what keeps it from tracking, its status and last
 * point, the silence mail and its removal.
 */
export function PhoneDetail(props: Props) {
  const { email, sendsMail, version, device, status, recoveryKey, onUnlock, onChanged, onRemoved } = props
  const [removing, setRemoving] = useState(false)
  const open = readable(status)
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
        <p className="phone-detail-sub">{phoneLine(device, open)}</p>
      </div>
      <p className="phone-detail-state">
        {device.recording && <span className="phone-detail-chip">Recording</span>}
        {contactText(device)}
      </p>
      {!recoveryKey && (device.status !== null || (device.recording && device.lastDay !== null)) && (
        <>
          <p className="card-text">Unlock your history to see how this phone is doing.</p>
          <div className="actions">
            <Button variant="plain" onClick={onUnlock}>
              Unlock
            </Button>
          </div>
        </>
      )}
      {problemsOf(device, open).map((problem, index) => (
        <StatusWarning key={problem.title} problem={problem} primary={index === 0} />
      ))}
      {status === "unreadable" && <ErrorMessage>This phone's status couldn't be opened.</ErrorMessage>}
      {recoveryKey && device.recording && device.identity && device.lastDay !== null && (
        <PhoneFacts recoveryKey={recoveryKey} device={device} />
      )}
      {open && <StatusFacts status={open} silent={isSilent(device, open)} />}
      <SilenceMail device={device} sendsMail={sendsMail} onSaved={onChanged} />
      {open && (
        <CopyButton text={diagnosticsText(device, open, version)} variant="plain" label="Copy diagnostics" showOnFail />
      )}
      {removing ? (
        <div className="form-stack">
          <p className="card-text">
            After removal, {device.name} can't send or read. Its history stays.{" "}
            {device.recording &&
              "This phone records your history. Removing it stops recording until you set up a phone with your password. Without Password unlock, you also need your 24 recovery words. "}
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
