/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { useEffect, useState } from "react"
import type { Device } from "../api/devices.ts"
import type { Me } from "../api/request.ts"
import { LoopbackNote } from "../components/features/devices/LoopbackNote.tsx"
import { PhoneDetail } from "../components/features/devices/PhoneDetail.tsx"
import { focusTitle, type SectionHead } from "../components/features/settings/SettingsHead.tsx"
import { Button } from "../components/ui/Button.tsx"
import { ErrorMessage } from "../components/ui/ErrorMessage.tsx"
import { Row, Rows } from "../components/ui/Rows.tsx"
import type { OpenedStatus } from "../history/deviceStatus.ts"
import { type Load, useFresh } from "../hooks/useLoad.ts"
import { onlyThisComputer } from "../utils/pairingLink.ts"

type Props = {
  me: Me
  head: SectionHead
  devices: Load<Device[]>
  /** By the phone's ID, null while the history is locked. */
  statuses: Load<Map<string, OpenedStatus> | null>
  recoveryKey: Uint8Array | null
  onAddPhone: () => void
  onUnlock: () => void
}

const hasMoreUnlocked = ({ status, recording, lastDay }: Device) => status !== null || (recording && lastDay !== null)

/** The phones of the account under each other. */
export function PhonesTab({ me, head, devices, statuses, recoveryKey, onAddPhone, onUnlock }: Props) {
  const { data, failed, reload } = devices
  // A removed phone leaves at once, before the list loads again or if that fails.
  const [removed, setRemoved] = useState<string[]>([])
  const phones = data?.filter((device) => !removed.includes(device.id))
  const local = onlyThisComputer(location.hostname)
  useFresh(devices)
  useEffect(() => {
    const onShow = () => document.visibilityState === "visible" && reload()
    addEventListener("visibilitychange", onShow)
    return () => removeEventListener("visibilitychange", onShow)
  }, [reload])

  function remove(id: string) {
    setRemoved((ids) => [...ids, id])
    reload()
    focusTitle()
  }

  return (
    <>
      {head({
        action: !local && (
          <Button variant="plain" onClick={onAddPhone}>
            Add a phone
          </Button>
        )
      })}
      {failed && <ErrorMessage onRetry={reload}>Loading your phones didn't work.</ErrorMessage>}
      {recoveryKey && statuses.failed && (
        <ErrorMessage onRetry={statuses.reload}>Opening your phones' status didn't work.</ErrorMessage>
      )}
      {!recoveryKey && phones?.some(hasMoreUnlocked) && (
        <p className="settings-text">
          Unlock your history to see more about your phones.{" "}
          <Button variant="plain" onClick={onUnlock}>
            Unlock
          </Button>
        </p>
      )}
      {phones?.length === 0 && (
        <Rows label="Phones">
          <Row label="No phone is paired yet." />
        </Rows>
      )}
      {phones?.map((device) => (
        <PhoneDetail
          key={device.id}
          email={me.email}
          sendsMail={me.sendsMail}
          version={me.version}
          device={device}
          status={statuses.data?.get(device.id)}
          recoveryKey={recoveryKey}
          onChanged={reload}
          onRemoved={() => remove(device.id)}
        />
      ))}
      {local && <LoopbackNote />}
    </>
  )
}
