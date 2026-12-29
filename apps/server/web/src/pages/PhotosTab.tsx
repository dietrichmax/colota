/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { useCallback, useState } from "react"
import { type Immich, readImmichAccount } from "../api/immich.ts"
import { ApiKeyDialog } from "../components/features/photos/ApiKeyDialog.tsx"
import { keyState, mayDoEverything, NEEDED_TEXT } from "../components/features/photos/keyText.ts"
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
  photos: Load<PhotoList | null>
  /** Null while the history is locked. */
  recoveryKey: Uint8Array | null
  onUnlock: () => void
}

/** The user's own connection to Immich. */
export function PhotosTab({ head, immich, photos, recoveryKey, onUnlock }: Props) {
  useFresh(photos)
  const [open, setOpen] = useState<"key" | "disconnect" | null>(null)
  const close = () => setOpen(null)
  const key = photos.data?.key ?? null
  const check = useLoad(useCallback(() => (key ? readImmichAccount(key) : Promise.resolve(null)), [key]))
  const account = key && check.data?.kind === "ok" ? check.data.account : null
  const state = check.data && keyState(check.data)

  async function store(next: string | null) {
    await storeKey(recoveryKey!, next)
    photos.reload()
    // Connect Immich or Disconnect is gone then.
    if (!key || !next) focusTitle()
  }

  if (immich.failed || photos.failed) {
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
          <p className="rows-text">Shows your photos from Immich at your visits and trips. {PASS_THROUGH}</p>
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
            mayDoEverything(account) &&
            `This key may do everything in Immich. One with ${NEEDED_TEXT} is enough.`
          }
        >
          <Row label="Your API key" warning={state?.warning}>
            <span className="row-value">{state?.text}</span>
            <Button variant="plain" aria-label="Change your API key" onClick={() => setOpen("key")}>
              Change
            </Button>
          </Row>
        </Rows>
      )}
      {(check.failed || (check.data && !state)) && (
        <ErrorMessage onRetry={check.reload}>Checking your API key didn't work.</ErrorMessage>
      )}
      {open === "key" && <ApiKeyDialog change={key !== null} onKey={store} onClose={close} />}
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
        </ConfirmDialog>
      )}
    </>
  )
}
