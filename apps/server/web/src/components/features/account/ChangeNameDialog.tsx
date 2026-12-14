/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { type FormEvent, useLayoutEffect, useRef, useState } from "react"
import { rename, SignedOut } from "../../../api.ts"
import { tooManyAttempts } from "../../../utils/tooManyAttempts.ts"
import { Button } from "../../ui/Button.tsx"
import { Dialog } from "../../ui/Dialog.tsx"
import { ErrorMessage } from "../../ui/ErrorMessage.tsx"
import { TextField } from "../../ui/TextField.tsx"

type Props = { name: string; onSaved: () => void; onClose: () => void; onSignedOut: () => void }

export function ChangeNameDialog({ name, onSaved, onClose, onSignedOut }: Props) {
  const ref = useRef<HTMLDialogElement>(null)
  const [value, setValue] = useState(name)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useLayoutEffect(() => ref.current?.showModal(), [])

  async function save(event: FormEvent) {
    event.preventDefault()
    const trimmed = value.trim()
    if (!trimmed) return setError("Enter a name.")
    setSaving(true)
    setError(null)
    try {
      const result = await rename(trimmed)
      if (result.kind === "ok") {
        onSaved()
        ref.current?.close()
        return
      }
      setError(result.kind === "limited" ? tooManyAttempts(result.retryAfterSeconds) : "Saving didn't work. Try again.")
    } catch (failure) {
      if (failure instanceof SignedOut) return onSignedOut()
      setError("Saving didn't work. Try again.")
    }
    setSaving(false)
  }

  return (
    <Dialog ref={ref} title="Edit name" onClose={onClose}>
      <form className="dialog-form" onSubmit={save}>
        <TextField
          label="Name"
          value={value}
          maxLength={100}
          autoComplete="name"
          required
          autoFocus
          onChange={(event) => setValue(event.target.value)}
        />
        {error && <ErrorMessage>{error}</ErrorMessage>}
        <div className="actions">
          <Button variant="plain" onClick={() => ref.current?.close()} disabled={saving}>
            Cancel
          </Button>
          <Button type="submit" disabled={saving}>
            {saving ? "Saving…" : "Save"}
          </Button>
        </div>
      </form>
    </Dialog>
  )
}
