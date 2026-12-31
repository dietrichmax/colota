/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { useCallback, useState } from "react"
import { type Immich, readImmichAccount } from "../api/immich.ts"
import { ApiKeyDialog } from "../components/features/photos/ApiKeyDialog.tsx"
import { ALL_TEXT, keyState, mayDoEverything, mayUpload, UPLOAD } from "../components/features/photos/keyText.ts"
import { PhotoChoicesRows } from "../components/features/photos/PhotoChoicesRows.tsx"
import { focusTitle, type SectionHead } from "../components/features/settings/SettingsHead.tsx"
import { Button } from "../components/ui/Button.tsx"
import { ConfirmDialog } from "../components/ui/ConfirmDialog.tsx"
import { ErrorMessage } from "../components/ui/ErrorMessage.tsx"
import { Row, Rows } from "../components/ui/Rows.tsx"
import { type Load, useFresh, useLoad } from "../hooks/useLoad.ts"
import { type PhotoList, storeKey } from "../photos/photoList.ts"

const PASS_THROUGH = "Photos stay in Immich. They only pass through this server and are not saved here."

type Props = {
  head: SectionHead
  immich: Load<Immich | null>
  /** With the `connection` the list was read for. */
  photos: Load<(PhotoList & { connection: string }) | null>
  /** Null while the history is locked. */
  recoveryKey: Uint8Array | null
  onHidden: () => void
  onUnlock: () => void
}

/** The user's own connection to Immich. */
export function PhotosTab({ head, immich, photos, recoveryKey, onHidden, onUnlock }: Props) {
  // An admin may have connected another Immich since the menu loaded, so both are read again.
  useFresh(immich)
  useFresh(photos)
  const [open, setOpen] = useState<"key" | "disconnect" | null>(null)
  const close = () => setOpen(null)
  const key = photos.data?.key ?? null
  // The stored key is checked with the `connection` its list was read for. A typed key goes to the Immich of now.
  const readFor = photos.data?.connection
  const connection = immich.data?.connection
  const check = useLoad(
    useCallback(
      () => (key && readFor ? readImmichAccount({ key, connection: readFor }) : Promise.resolve(null)),
      [key, readFor]
    )
  )
  const account = key && check.data?.kind === "ok" ? check.data.account : null
  const state = check.data && keyState(check.data)

  async function store(next: string | null) {
    await storeKey(recoveryKey!, next)
    photos.reload()
    // Connect Immich or Disconnect is gone then.
    if (!key || !next) focusTitle()
  }

  // A failed read of the server's Immich keeps what is shown, the key dialog above all, while there is something.
  if ((immich.failed && !immich.data) || photos.failed) {
    return (
      <>
        {head()}
        <ErrorMessage onRetry={immich.failed ? immich.reload : photos.reload}>
          Loading the photo settings didn't work.
        </ErrorMessage>
      </>
    )
  }
  return (
    <>
      {head({
        action: key && (
          <Button variant="plain" onClick={() => setOpen("disconnect")}>
            Disconnect
          </Button>
        )
      })}
      {!recoveryKey && (
        <Rows label="Immich" text={PASS_THROUGH}>
          <Row label="Your API key">
            <Button variant="plain" onClick={onUnlock}>
              Unlock to see it
            </Button>
          </Row>
        </Rows>
      )}
      {photos.data && !key && (
        <>
          <p className="rows-text">Shows your photos from Immich with your visits and trips. {PASS_THROUGH}</p>
          <div className="actions">
            <Button onClick={() => setOpen("key")}>Connect Immich</Button>
          </div>
        </>
      )}
      {key && (
        <Rows
          label="Connected to Immich"
          titled
          text={account?.email ? `As ${account.email}. ${PASS_THROUGH}` : PASS_THROUGH}
          footer={
            account &&
            (mayDoEverything(account)
              ? `This key may do everything in Immich. One with ${ALL_TEXT} is enough.`
              : !mayUpload(account) && `To upload photos from Colota, give this key ${UPLOAD} in Immich.`)
          }
        >
          <Row label="Your API key" warning={state?.warning}>
            <span className="row-value">{state?.text}</span>
            <Button variant="plain" aria-label="Change your API key" onClick={() => setOpen("key")}>
              Change
            </Button>
          </Row>
          {recoveryKey && (
            <PhotoChoicesRows
              recoveryKey={recoveryKey}
              uploads={account !== null && mayUpload(account)}
              onHidden={onHidden}
            />
          )}
        </Rows>
      )}
      {(check.failed || (check.data && !state)) && (
        <ErrorMessage
          onRetry={() => {
            immich.reload()
            check.reload()
          }}
        >
          Checking your API key didn't work.
        </ErrorMessage>
      )}
      {/* Locking the history closes the dialog, with the key typed into it. */}
      {open === "key" && recoveryKey && connection && (
        <ApiKeyDialog
          change={key !== null}
          connection={connection}
          onKey={store}
          onFailed={immich.reload}
          onClose={close}
        />
      )}
      {open === "disconnect" && (
        <ConfirmDialog
          title="Disconnect Immich?"
          confirm="Disconnect"
          busy="Disconnecting…"
          danger
          onConfirm={() => store(null)}
          problem={() => "Disconnecting didn't work. Try again."}
          onClose={close}
        >
          <p>This server deletes your API key and shows no more photos. Your photos stay in Immich.</p>
          <p>The key still works in Immich, so delete it there too.</p>
        </ConfirmDialog>
      )}
    </>
  )
}
