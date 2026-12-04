/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { listDevices, type Me } from "../api.ts"
import { AddPhone } from "../components/AddPhone.tsx"
import { Button } from "../components/Button.tsx"
import { ErrorMessage } from "../components/ErrorMessage.tsx"
import { PageHeading } from "../components/PageHeading.tsx"
import { PhoneList } from "../components/PhoneList.tsx"
import { Row, Rows } from "../components/Rows.tsx"
import { useLoad } from "../useLoad.ts"

export function SettingsPage({ me }: { me: Me }) {
  const { data: devices, failed: loadFailed, reload: load } = useLoad(listDevices)

  return (
    <>
      <PageHeading title="Settings" />
      {devices && <PhoneList email={me.email} devices={devices} onRemoved={load} />}
      {loadFailed && (
        <ErrorMessage>
          Loading your phones didn't work.{" "}
          <Button variant="outlined" onClick={load}>
            Try again
          </Button>
        </ErrorMessage>
      )}
      <AddPhone email={me.email} onPaired={load} />
      <Rows label="Account" titled>
        <Row label="Email">{me.email}</Row>
      </Rows>
      <Rows label="This server" titled>
        <Row label="Version">{me.version}</Row>
      </Rows>
    </>
  )
}
