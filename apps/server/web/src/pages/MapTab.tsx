/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { useState } from "react"
import { type MapSource, readMap } from "../api.ts"
import { StreetMapForm } from "../components/features/map/StreetMapForm.tsx"
import { Button } from "../components/ui/Button.tsx"
import { ErrorMessage } from "../components/ui/ErrorMessage.tsx"
import { MapIcon } from "../components/ui/icons.tsx"
import { ListRow } from "../components/ui/ListRow.tsx"
import { Rows } from "../components/ui/Rows.tsx"
import { useLoad } from "../hooks/useLoad.ts"

const EDIT_ID = "street-map-edit"

const statusOf = (source: MapSource | null) =>
  source ? new URL(source.style).host : "maps.mxd.codes · Default base map"

type Props = { admin: boolean; onSignedOut: () => void }

/** The street map every map on the server shows, which an admin can point elsewhere. */
export function MapTab({ admin, onSignedOut }: Props) {
  const { data, failed, reload } = useLoad(readMap)
  const [editing, setEditing] = useState(false)

  function close(saved: boolean) {
    setEditing(false)
    if (saved) reload()
    requestAnimationFrame(() => document.getElementById(EDIT_ID)?.focus())
  }

  if (failed) {
    return (
      <ErrorMessage>
        Loading the map settings didn't work.{" "}
        <Button variant="plain" onClick={reload}>
          Try again
        </Button>
      </ErrorMessage>
    )
  }
  if (data === undefined) return null
  if (editing) return <StreetMapForm source={data} onClose={close} onSignedOut={onSignedOut} />

  return (
    <Rows
      label="Everyone on this server"
      titled
      footer={admin && "Saving leaves the maps already open as they are. They change once the page loads again."}
    >
      <ListRow
        icon={<MapIcon />}
        title="Street map"
        status={statusOf(data)}
        actions={
          admin && (
            <Button variant="plain" id={EDIT_ID} aria-label="Edit street map" onClick={() => setEditing(true)}>
              Edit
            </Button>
          )
        }
      />
    </Rows>
  )
}
