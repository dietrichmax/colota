/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { useCallback, useEffect, useState } from "react"
import { listDevices } from "../api.ts"
import { openStatuses } from "../history/deviceStatus.ts"
import { BrowserList } from "../components/features/devices/BrowserList.tsx"
import { Button } from "../components/ui/Button.tsx"
import { ErrorMessage } from "../components/ui/ErrorMessage.tsx"
import { LiveLinkList } from "../components/features/devices/LiveLinkList.tsx"
import { PlusIcon } from "../components/ui/icons.tsx"
import { LoopbackNote } from "../components/features/devices/LoopbackNote.tsx"
import { PhoneDetail } from "../components/features/devices/PhoneDetail.tsx"
import { PhoneList, phoneRowId } from "../components/features/devices/PhoneList.tsx"
import { onlyThisComputer } from "../utils/pairingLink.ts"
import { useLoad } from "../hooks/useLoad.ts"
import "./DevicesTab.css"

const ADD_PHONE_ID = "add-phone"

type Props = {
  email: string
  sendsMail: boolean
  version: string
  recoveryKey: Uint8Array | null
  onAddPhone: () => void
  onLockHere: () => Promise<void>
  onUnlock: () => void
}

/** The phones that record, the picked one beside them, the live links they share and the browsers signed in to the account. */
export function DevicesTab({ email, sendsMail, version, recoveryKey, onAddPhone, onLockHere, onUnlock }: Props) {
  const { data: listed, failed: loadFailed, reload: load } = useLoad(listDevices)
  const readStatuses = useCallback(
    () => (recoveryKey && listed ? openStatuses(recoveryKey, listed) : Promise.resolve(null)),
    [recoveryKey, listed]
  )
  const { data: opened, failed: statusesFailed, reload: reopen } = useLoad(readStatuses)
  useEffect(() => {
    const onShow = () => document.visibilityState === "visible" && load()
    addEventListener("visibilitychange", onShow)
    return () => removeEventListener("visibilitychange", onShow)
  }, [load])
  // A lock hides them at once, before the read that follows it.
  const statuses = (recoveryKey && opened) || null
  const [picked, setPicked] = useState<string | null>(null)
  // A removed phone leaves at once, before the list loads again or if that fails.
  const [removed, setRemoved] = useState<string[]>([])
  const local = onlyThisComputer(location.hostname)
  const devices = listed?.filter((device) => !removed.includes(device.id))
  const shown = devices?.find((device) => device.id === picked) ?? devices?.[0]

  function remove(id: string) {
    setRemoved((ids) => [...ids, id])
    load()
    const rest = devices?.filter((device) => device.id !== id) ?? []
    const at = devices?.findIndex((device) => device.id === id) ?? 0
    const next = rest[Math.min(at, rest.length - 1)]
    if (next) setPicked(next.id)
    requestAnimationFrame(() => document.getElementById(next ? phoneRowId(next.id) : ADD_PHONE_ID)?.focus())
  }

  return (
    <div className="devices">
      <div className="devices-grid">
        <div className="devices-phones">
          {devices && (
            <PhoneList
              devices={devices}
              statuses={statuses}
              selected={shown?.id ?? null}
              onSelect={setPicked}
              onRefresh={load}
            />
          )}
          {loadFailed && (
            <ErrorMessage>
              Loading your phones didn't work.{" "}
              <Button variant="plain" onClick={load}>
                Try again
              </Button>
            </ErrorMessage>
          )}
          {recoveryKey && statusesFailed && (
            <ErrorMessage>
              Opening your phones' status didn't work.{" "}
              <Button variant="plain" onClick={reopen}>
                Try again
              </Button>
            </ErrorMessage>
          )}
        </div>
        {shown && (
          <PhoneDetail
            key={shown.id}
            email={email}
            sendsMail={sendsMail}
            version={version}
            device={shown}
            status={statuses?.get(shown.id)}
            recoveryKey={recoveryKey}
            onUnlock={onUnlock}
            onChanged={load}
            onRemoved={() => remove(shown.id)}
          />
        )}
        <div className="devices-add">
          {local ? (
            <LoopbackNote />
          ) : (
            <div className="actions">
              <Button id={ADD_PHONE_ID} variant="secondary" onClick={onAddPhone}>
                <PlusIcon />
                Add a phone
              </Button>
            </div>
          )}
        </div>
        <div className="devices-rest">
          <LiveLinkList />
          <BrowserList onLockHere={onLockHere} />
        </div>
      </div>
    </div>
  )
}
