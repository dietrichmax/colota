/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { type FormEvent, type ReactNode, useState } from "react"
import { type MapStoreResult } from "../../../api.ts"
import { useMounted } from "../../../hooks/useMounted.ts"
import { tooManyAttempts } from "../../../utils/tooManyAttempts.ts"
import { BackLink } from "../../ui/BackLink.tsx"
import { Button } from "../../ui/Button.tsx"
import { ErrorMessage } from "../../ui/ErrorMessage.tsx"
import { Note } from "../../ui/Note.tsx"
import { Rows } from "../../ui/Rows.tsx"
import "./MapForm.css"

export type MapFormProps = {
  /** A save or delete worked, also when the admin has left the editor meanwhile. */
  onStored: () => void
  onClose: () => void
}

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
      <div className="row stacked map-form-fields">{children}</div>
    </Rows>
  )
}

/** An admin's editor for one map everyone on the server can show. */
export function MapForm({ saveLabel, store, extra, onStored, onClose, children }: Props) {
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // An answer that arrives after the editor was left doesn't close the one open by then.
  const here = useMounted()

  async function save(event: FormEvent) {
    event.preventDefault()
    setSaving(true)
    setError(null)
    const result = await store()
    if (result.kind === "ok") {
      onStored()
      if (here.current) onClose()
      return
    }
    setError(
      result.kind === "refused"
        ? result.message
        : result.kind === "limited"
          ? tooManyAttempts(result.retryAfterSeconds)
          : "Saving didn't work. Try again."
    )
    setSaving(false)
  }

  return (
    <form className="map-form" onSubmit={save}>
      <BackLink label="Map settings" onClick={onClose} />
      {children}
      <Note>
        Every browser loads the map from its own address, so the provider sees the viewer's IP address and the areas
        shown. Visitors can read the address too, so restrict an API key in it to this server.
      </Note>
      {error && <ErrorMessage>{error}</ErrorMessage>}
      <div className="actions map-form-actions">
        {extra}
        <Button variant="plain" onClick={onClose} disabled={saving}>
          Cancel
        </Button>
        <Button type="submit" disabled={saving}>
          {saving ? "Saving…" : saveLabel}
        </Button>
      </div>
    </form>
  )
}
