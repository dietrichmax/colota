/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { type FormEvent, useLayoutEffect, useRef, useState } from "react"
import { type Immich, storeImmich } from "../../../api/immich.ts"
import { tooManyAttempts } from "../../../utils/tooManyAttempts.ts"
import { Button } from "../../ui/Button.tsx"
import { Dialog } from "../../ui/Dialog.tsx"
import { ErrorMessage } from "../../ui/ErrorMessage.tsx"
import { TextField } from "../../ui/TextField.tsx"

type Props = { immich: Immich | null; onStored: () => void; onClose: () => void }

/** Connects Immich or changes its addresses. */
export function ImmichDialog({ immich, onStored, onClose }: Props) {
  const ref = useRef<HTMLDialogElement>(null)
  const [address, setAddress] = useState(immich?.address ?? "")
  const [openAddress, setOpenAddress] = useState(immich?.openAddress ?? "")
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useLayoutEffect(() => ref.current?.showModal(), [])

  async function store(event: FormEvent) {
    event.preventDefault()
    setSaving(true)
    setError(null)
    const result = await storeImmich({ address, openAddress })
    setSaving(false)
    if (result.kind === "ok") {
      onStored()
      ref.current?.close()
    } else if (result.kind === "refused") setError(`${result.message}.`)
    else
      setError(result.kind === "limited" ? tooManyAttempts(result.retryAfterSeconds) : "Saving didn't work. Try again.")
  }

  return (
    <Dialog ref={ref} title={immich ? "Change addresses" : "Connect Immich"} busy={saving} onClose={onClose}>
      <form className="form-stack" onSubmit={store}>
        <TextField
          label="Address Colota uses"
          type="url"
          value={address}
          maxLength={300}
          required
          autoFocus
          autoComplete="off"
          placeholder="http://immich:2283"
          hint={`Where this server reaches Immich 3.2 or newer. Outside your own network it needs https://.${
            immich
              ? " Changing it deletes every user's API key from this server, so everyone has to connect again."
              : ""
          }`}
          onChange={(event) => setAddress(event.target.value)}
        />
        <TextField
          label="Address for opening Immich"
          type="url"
          value={openAddress}
          maxLength={300}
          autoComplete="off"
          placeholder="https://photos.example.com"
          hint="Optional. Where your browser opens Immich, for the link beside a photo."
          onChange={(event) => setOpenAddress(event.target.value)}
        />
        {error && <ErrorMessage>{error}</ErrorMessage>}
        <div className="actions">
          <Button variant="plain" onClick={() => ref.current?.close()} disabled={saving}>
            Cancel
          </Button>
          <Button type="submit" disabled={saving}>
            {immich ? (saving ? "Saving…" : "Save") : saving ? "Connecting…" : "Connect"}
          </Button>
        </div>
      </form>
    </Dialog>
  )
}
