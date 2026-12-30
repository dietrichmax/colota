/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { useState } from "react"
import { type Immich, removeImmich } from "../api/immich.ts"
import { ImmichDialog } from "../components/features/photos/ImmichDialog.tsx"
import { focusTitle, type SectionHead } from "../components/features/settings/SettingsHead.tsx"
import { Button } from "../components/ui/Button.tsx"
import { ConfirmDialog } from "../components/ui/ConfirmDialog.tsx"
import { ErrorMessage } from "../components/ui/ErrorMessage.tsx"
import { Row, Rows } from "../components/ui/Rows.tsx"
import { type Load, useFresh } from "../hooks/useLoad.ts"

const ABOUT = "Lets everyone on this server connect their own Immich account under Photos."

type Props = { head: SectionHead; immich: Load<Immich | null> }

/** The Immich everyone on the server can connect to. Only admins open this section. */
export function ImmichTab({ head, immich }: Props) {
  const { data, failed, reload } = immich
  useFresh(immich)
  const [open, setOpen] = useState<"edit" | "remove" | null>(null)
  const close = () => setOpen(null)

  function stored() {
    reload()
    // Connect Immich is gone then.
    if (!data) focusTitle()
  }

  if (data === undefined || failed) {
    return (
      <>
        {head()}
        {failed && <ErrorMessage onRetry={reload}>Loading the Immich settings didn't work.</ErrorMessage>}
      </>
    )
  }
  return (
    <>
      {head({
        action: data && (
          <Button variant="plain" onClick={() => setOpen("remove")}>
            Remove
          </Button>
        )
      })}
      {data ? (
        <Rows label="Addresses" text={ABOUT}>
          <Row label="Address Colota uses">
            <span className="row-value">{data.address}</span>
            <Button variant="plain" aria-label="Change the address Colota uses" onClick={() => setOpen("edit")}>
              Change
            </Button>
          </Row>
          <Row label="Address for opening Immich">
            <span className="row-value">{data.openAddress ?? "not set"}</span>
            <Button variant="plain" aria-label="Change the address for opening Immich" onClick={() => setOpen("edit")}>
              Change
            </Button>
          </Row>
        </Rows>
      ) : (
        <>
          <p className="rows-text">{ABOUT}</p>
          <div className="actions">
            <Button onClick={() => setOpen("edit")}>Connect Immich</Button>
          </div>
        </>
      )}
      {open === "remove" ? (
        <ConfirmDialog
          title="Remove Immich?"
          confirm="Remove"
          busy="Removing…"
          danger
          onConfirm={async () => {
            await removeImmich()
            reload()
            focusTitle()
          }}
          problem={() => "Removing Immich didn't work. Try again."}
          onClose={close}
        >
          <p>
            Nobody on this server sees photos any more. Every user's API key is deleted from this server, so everyone
            has to connect again once Immich is back.
          </p>
        </ConfirmDialog>
      ) : (
        open && <ImmichDialog immich={data} onStored={stored} onClose={close} />
      )}
    </>
  )
}
