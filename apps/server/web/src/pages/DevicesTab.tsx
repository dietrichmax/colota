/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { listDevices } from "../api.ts"
import { BrowserList } from "../components/features/devices/BrowserList.tsx"
import { Button } from "../components/ui/Button.tsx"
import { ErrorMessage } from "../components/ui/ErrorMessage.tsx"
import { LiveLinkList } from "../components/features/devices/LiveLinkList.tsx"
import { PlusIcon } from "../components/ui/icons.tsx"
import { LoopbackNote } from "../components/features/devices/LoopbackNote.tsx"
import { PhoneList } from "../components/features/devices/PhoneList.tsx"
import { onlyThisComputer } from "../pairingLink.ts"
import { useLoad } from "../useLoad.ts"

type Props = { email: string; onAddPhone: () => void; onLockHere: () => Promise<void> }

/** The phones that record, the live links they share and the browsers signed in to the account. */
export function DevicesTab({ email, onAddPhone, onLockHere }: Props) {
  const { data: devices, failed: loadFailed, reload: load } = useLoad(listDevices)
  const local = onlyThisComputer(location.hostname)

  return (
    <>
      {devices && (
        <PhoneList
          email={email}
          devices={devices}
          onRemoved={load}
          action={
            !local && (
              <Button variant="secondary" onClick={onAddPhone}>
                <PlusIcon />
                Add a phone
              </Button>
            )
          }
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
      {local && <LoopbackNote />}
      <LiveLinkList />
      <BrowserList onLockHere={onLockHere} />
    </>
  )
}
