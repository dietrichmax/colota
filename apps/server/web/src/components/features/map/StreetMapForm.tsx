/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { type FormEvent, useState } from "react"
import { type MapSource, SignedOut, storeMap } from "../../../api.ts"
import { tooManyAttempts } from "../../../utils/tooManyAttempts.ts"
import { BackLink } from "../../ui/BackLink.tsx"
import { Button } from "../../ui/Button.tsx"
import { ErrorMessage } from "../../ui/ErrorMessage.tsx"
import { Note } from "../../ui/Note.tsx"
import { Rows } from "../../ui/Rows.tsx"
import { TextField } from "../../ui/TextField.tsx"
import "./StreetMapForm.css"

type Props = { source: MapSource | null; onClose: (saved: boolean) => void; onSignedOut: () => void }

/** The admin's editor for the street map: its style for light and dark mode and the credits it needs. */
export function StreetMapForm({ source, onClose, onSignedOut }: Props) {
  const [style, setStyle] = useState(source?.style ?? "")
  const [dark, setDark] = useState(source?.dark ?? "")
  const [attribution, setAttribution] = useState(source?.attribution ?? "")
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function save(event: FormEvent) {
    event.preventDefault()
    setSaving(true)
    setError(null)
    try {
      const result = await storeMap({ style: style.trim(), dark: dark.trim(), attribution })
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
    <form className="street-map-form" onSubmit={save}>
      <BackLink label="Map settings" onClick={() => onClose(false)} />
      <Rows label="Street map" titled>
        <div className="row street-map-fields">
          <TextField
            label="Style URL"
            type="url"
            value={style}
            maxLength={2000}
            autoFocus
            required={dark.trim() !== ""}
            hint="A MapLibre style JSON. Leave it empty for maps.mxd.codes."
            onChange={(event) => setStyle(event.target.value)}
          />
          <TextField
            label="Style for dark mode"
            type="url"
            value={dark}
            maxLength={2000}
            hint="Optional. Without it, dark mode shows the style above."
            onChange={(event) => setDark(event.target.value)}
          />
          <TextField
            label="Attribution"
            value={attribution}
            maxLength={300}
            required={style.trim() !== ""}
            placeholder="© OpenStreetMap contributors"
            hint="The credits the map's licence asks for, shown under every map."
            onChange={(event) => setAttribution(event.target.value)}
          />
        </div>
      </Rows>
      <Note>
        Every browser loads the map from these addresses, so the provider sees its IP address and the areas shown.
        Visitors can read the addresses too, so restrict an API key in them to this server.
      </Note>
      {error && <ErrorMessage>{error}</ErrorMessage>}
      <div className="actions street-map-actions">
        <Button variant="plain" onClick={() => onClose(false)} disabled={saving}>
          Cancel
        </Button>
        <Button type="submit" disabled={saving}>
          {saving ? "Saving…" : "Save"}
        </Button>
      </div>
    </form>
  )
}
