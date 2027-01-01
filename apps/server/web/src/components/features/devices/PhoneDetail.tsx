/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { useCallback, useState } from "react"
import { type Device, removeDevice } from "../../../api/devices.ts"
import { type OpenedStatus, readable } from "../../../history/deviceStatus.ts"
import { readLastPoint } from "../../../history/lastPoint.ts"
import { useLoad } from "../../../hooks/useLoad.ts"
import { errorMessage } from "../../../utils/refusedMessage.ts"
import { Button } from "../../ui/Button.tsx"
import { ConfirmDialog } from "../../ui/ConfirmDialog.tsx"
import { CopyButton } from "../../ui/CopyButton.tsx"
import { ErrorMessage } from "../../ui/ErrorMessage.tsx"
import { Row, Rows } from "../../ui/Rows.tsx"
import { Warning } from "../../ui/Warning.tsx"
import { SilenceMail } from "./SilenceMail.tsx"
import { appText, batteryText, diagnosticsText, phoneState, problemsOf } from "./statusText.ts"
import "./PhoneDetail.css"

type Props = {
  sendsMail: boolean
  version: string
  device: Device
  /** Undefined without a recovery key, while it opens and when the phone never sent one. */
  status: OpenedStatus | undefined
  recoveryKey: Uint8Array | null
  onChanged: () => void
  onRemoved: () => void
}

/** A phone: how it is doing in a sentence, what keeps it from tracking, the silence mail and its removal. */
export function PhoneDetail(props: Props) {
  const { sendsMail, version, device, status, recoveryKey, onChanged, onRemoved } = props
  const [removing, setRemoving] = useState(false)
  const open = readable(status)
  // Each load of the list brings a new `device`, so it also reads a point added to the same day.
  const read = useCallback(
    () =>
      recoveryKey && device.recording && device.identity && device.lastDay !== null
        ? readLastPoint(recoveryKey, device.identity, device.lastDay)
        : Promise.resolve(null),
    [recoveryKey, device]
  )
  const last = useLoad(read)
  const point = recoveryKey ? last.data?.point : null
  const reading = recoveryKey !== null && last.data === undefined && !last.failed
  const battery = point ? batteryText(point) : null
  const app = open && appText(open)

  async function remove() {
    await removeDevice(device.id)
    onRemoved()
  }

  return (
    <div className="content">
      <div>
        <h2 className="settings-lead">{device.name}</h2>
        <p className="settings-text">{phoneState(device, open, reading ? undefined : (point?.at ?? null))}</p>
      </div>
      {problemsOf(device, open).map(({ title, text, fix }, index) => (
        <Warning key={title} title={title} fix={fix} primary={index === 0}>
          {text}
        </Warning>
      ))}
      {status === "unreadable" && <ErrorMessage>This phone's status couldn't be opened.</ErrorMessage>}
      {last.failed && <ErrorMessage onRetry={last.reload}>Reading the last point didn't work.</ErrorMessage>}
      {recoveryKey && last.data && last.data.unreadable > 0 && (
        <ErrorMessage>
          {last.data.unreadable === 1 ? "1 part" : `${last.data.unreadable} parts`} of its last day couldn't be opened,
          so its last point may be later.
        </ErrorMessage>
      )}
      <Rows label={device.name}>
        {battery && <Row label="Battery">{battery}</Row>}
        {app && <Row label="App">{app}</Row>}
        <SilenceMail device={device} sendsMail={sendsMail} onSaved={onChanged} />
        <div className="row phone-actions">
          {open && (
            <div>
              <CopyButton
                text={diagnosticsText(device, open, version)}
                variant="plain"
                label="Copy diagnostics"
                showOnFail
              />
            </div>
          )}
          <Button variant="plain" aria-label={`Remove access of ${device.name}`} onClick={() => setRemoving(true)}>
            Remove access
          </Button>
        </div>
      </Rows>
      {removing && (
        <ConfirmDialog
          title="Remove access?"
          confirm="Remove access"
          busy="Removing…"
          danger
          onConfirm={remove}
          problem={(error) => errorMessage(error, "Removing the phone")}
          onClose={() => setRemoving(false)}
        >
          <p className="card-text">
            {device.name} can't send or read any more, its history stays.
            {device.recording &&
              " Recording stops until you set up a phone with your password. If Browser access isn't set up, you also need your 24 recovery words."}
          </p>
        </ConfirmDialog>
      )}
    </div>
  )
}
