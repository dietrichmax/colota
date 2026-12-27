/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { type FormEvent, type ReactNode, useState } from "react"
import { Button } from "./Button.tsx"
import { ErrorMessage } from "./ErrorMessage.tsx"
import { NewPasswordField } from "./NewPasswordField.tsx"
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
  inline?: boolean
  /** Asks for a new password instead of the current one, with a button that shows it. */
  newPassword?: boolean
  /** Keeps the submit button off, as over plain HTTP. */
  disabled?: boolean
  /** Above the password, or under it when `inline`. */
  children?: ReactNode
}

export function PasswordForm({
  email,
  submit,
  busy,
  onSubmit,
  onCancel,
  danger,
  inline,
  newPassword,
  disabled,
  children
}: Props) {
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

  const field = newPassword ? (
    <NewPasswordField name="password" autoFocus />
  ) : (
    <TextField label="Password" name="password" type="password" autoComplete="current-password" required autoFocus />
  )
  const button = (
    <Button type="submit" variant={danger ? "danger" : "primary"} disabled={working || disabled}>
      {working ? busy : submit}
    </Button>
  )

  return (
    <form className="form-stack" onSubmit={send}>
      <input type="hidden" name="username" autoComplete="username" value={email} />
      {!inline && children}
      {inline ? (
        <div className="password-inline">
          {field}
          {button}
        </div>
      ) : (
        field
      )}
      {inline && children}
      {message && <ErrorMessage>{message}</ErrorMessage>}
      {!inline && (
        <div className="actions">
          {onCancel && (
            <Button variant="plain" onClick={onCancel} disabled={working}>
              Cancel
            </Button>
          )}
          {button}
        </div>
      )}
    </form>
  )
}
