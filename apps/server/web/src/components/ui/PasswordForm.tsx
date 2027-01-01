/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { type FormEvent, type ReactNode, useState } from "react"
import { Button } from "./Button.tsx"
import { ErrorMessage } from "./ErrorMessage.tsx"
import { NewPasswordField } from "./NewPasswordField.tsx"
import { PasswordField } from "./PasswordField.tsx"

type Props = {
  email: string
  submit: string
  busy: string
  /** Resolves with the message to show, or null when it worked. */
  onSubmit: (password: string) => Promise<string | null>
  onCancel?: () => void
  /** Asks for a new password instead of the current one, with a button that shows it. */
  newPassword?: boolean
  /** Between the password and the button. */
  children?: ReactNode
}

export function PasswordForm({ email, submit, busy, onSubmit, onCancel, newPassword, children }: Props) {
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
    <form className="form-stack" onSubmit={send}>
      <input type="hidden" name="username" autoComplete="username" value={email} />
      {newPassword ? <NewPasswordField autoFocus /> : <PasswordField autoFocus />}
      {children}
      {message && <ErrorMessage>{message}</ErrorMessage>}
      <div className="actions">
        <Button type="submit" disabled={working}>
          {working ? busy : submit}
        </Button>
        {onCancel && (
          <Button variant="plain" onClick={onCancel} disabled={working}>
            Cancel
          </Button>
        )}
      </div>
    </form>
  )
}
