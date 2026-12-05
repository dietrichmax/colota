/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { useState } from "react"
import { listDevices, type Me } from "../api.ts"
import { AddPhone } from "../components/AddPhone.tsx"
import { BrowserList } from "../components/BrowserList.tsx"
import { Button } from "../components/Button.tsx"
import { ErrorMessage } from "../components/ErrorMessage.tsx"
import { PlusIcon } from "../components/icons.tsx"
import { LoopbackNote } from "../components/LoopbackNote.tsx"
import { PageHeading } from "../components/PageHeading.tsx"
import { PhoneList } from "../components/PhoneList.tsx"
import { Row, Rows } from "../components/Rows.tsx"
import { onlyThisComputer } from "../pairingLink.ts"
import { useLoad } from "../useLoad.ts"

type Props = { me: Me; onLockHere: () => Promise<void> }

export function SettingsPage({ me, onLockHere }: Props) {
  const { data: devices, failed: loadFailed, reload: load } = useLoad(listDevices)
  const [adding, setAdding] = useState(false)
  const local = onlyThisComputer(location.hostname)

  return (
    <>
      <PageHeading title="Settings" />
      {devices && (
        <PhoneList
          email={me.email}
          devices={devices}
          onRemoved={load}
          action={
            !local &&
            !adding && (
              <Button onClick={() => setAdding(true)}>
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
          <Button variant="outlined" onClick={load}>
            Try again
          </Button>
        </ErrorMessage>
      )}
      {local && <LoopbackNote />}
      {adding && <AddPhone email={me.email} onPaired={load} onClose={() => setAdding(false)} />}
      <BrowserList onLockHere={onLockHere} />
      <Rows label="Account" titled>
        <Row label="Email">{me.email}</Row>
      </Rows>
      <Rows label="This server" titled>
        <Row label="Version">{me.version}</Row>
      </Rows>
    </>
  )
}
