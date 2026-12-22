/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { type FormEvent, type ReactNode, useState } from "react"
import { type MapStoreResult, SignedOut } from "../../../api.ts"
import { tooManyAttempts } from "../../../utils/tooManyAttempts.ts"
import { BackLink } from "../../ui/BackLink.tsx"
import { Button } from "../../ui/Button.tsx"
import { ErrorMessage } from "../../ui/ErrorMessage.tsx"
import { Note } from "../../ui/Note.tsx"
import { Rows } from "../../ui/Rows.tsx"
import "./MapForm.css"

export type MapFormProps = { onClose: (saved: boolean) => void; onSignedOut: () => void }

type Props = MapFormProps & {
  saveLabel: string
  store: () => Promise<MapStoreResult>
  /** A button at the other end of the row with Cancel and Save. */
  extra?: ReactNode
  /** The sections. */
  children: ReactNode
}

/** A card of fields; the ones in a `.map-form-pair` sit side by side where there is room. */
export function MapFormSection({ label, children }: { label: string; children: ReactNode }) {
  return (
    <Rows label={label} titled>
      <div className="row map-form-fields">{children}</div>
    </Rows>
  )
}

/** An admin's editor for one map everyone on the server can show. */
export function MapForm({ saveLabel, store, extra, onClose, onSignedOut, children }: Props) {
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function save(event: FormEvent) {
    event.preventDefault()
    setSaving(true)
    setError(null)
    try {
      const result = await store()
      if (result.kind === "ok") return onClose(true)
      setError(
        result.kind === "refused"
          ? result.message
          : result.kind === "limited"
            ? tooManyAttempts(result.retryAfterSeconds)
            : "Saving didn't work. Try again."
      )
    } catch (failure) {
      if (failure instanceof SignedOut) return onSignedOut()
      setError("Saving didn't work. Try again.")
    }
    setSaving(false)
  }

  return (
    <form className="map-form" onSubmit={save}>
      <BackLink label="Map settings" onClick={() => onClose(false)} />
      {children}
      <Note>
        Every browser loads the map from its own address, so the provider sees the viewer's IP address and the areas
        shown. Visitors can read the address too, so restrict an API key in it to this server.
      </Note>
      {error && <ErrorMessage>{error}</ErrorMessage>}
      <div className="actions map-form-actions">
        {extra}
        <Button variant="plain" onClick={() => onClose(false)} disabled={saving}>
          Cancel
        </Button>
        <Button type="submit" disabled={saving}>
          {saving ? "Saving…" : saveLabel}
        </Button>
      </div>
    </form>
  )
}
