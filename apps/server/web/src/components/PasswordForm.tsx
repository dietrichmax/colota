/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { type FormEvent, useState } from "react"
import { Button } from "./Button.tsx"
import { ErrorMessage } from "./ErrorMessage.tsx"
import { TextField } from "./TextField.tsx"
import "./PasswordForm.css"

type Props = {
  email: string
  submit: string
  busy: string
  /** Resolves with the message to show, or null when it worked. */
  onSubmit: (password: string) => Promise<string | null>
  onCancel?: () => void
  danger?: boolean
}

export function PasswordForm({ email, submit, busy, onSubmit, onCancel, danger }: Props) {
  const [working, setWorking] = useState(false)
  const [message, setMessage] = useState<string | null>(null)

  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const password = String(new FormData(event.currentTarget).get("password"))
    setWorking(true)
    setMessage(null)
    const failed = await onSubmit(password)
    setWorking(false)
    setMessage(failed)
  }

  return (
    <form className="password-form" onSubmit={send}>
      <input type="hidden" name="username" autoComplete="username" value={email} />
      <TextField label="Password" name="password" type="password" autoComplete="current-password" required autoFocus />
      {message && <ErrorMessage>{message}</ErrorMessage>}
      <div className="actions">
        <Button type="submit" variant={danger ? "danger" : "filled"} disabled={working}>
          {working ? busy : submit}
        </Button>
        {onCancel && (
          <Button variant="outlined" onClick={onCancel} disabled={working}>
            Cancel
          </Button>
        )}
      </div>
    </form>
  )
}
