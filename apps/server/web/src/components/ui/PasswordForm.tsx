/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { type FormEvent, type ReactNode, useState } from "react"
import { MIN_PASSWORD_LENGTH } from "../../password/rules.ts"
import { Button } from "./Button.tsx"
import { ErrorMessage } from "./ErrorMessage.tsx"
import { IconButton } from "./IconButton.tsx"
import { EyeIcon } from "./icons.tsx"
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
  const [shown, setShown] = useState(false)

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
    <TextField
      label="New password"
      name="password"
      type={shown ? "text" : "password"}
      autoComplete="new-password"
      required
      autoFocus
      minLength={MIN_PASSWORD_LENGTH}
      hint={`At least ${MIN_PASSWORD_LENGTH} characters.`}
      trailing={
        <IconButton label="Show password" aria-pressed={shown} onClick={() => setShown(!shown)}>
          <EyeIcon />
        </IconButton>
      }
    />
  ) : (
    <TextField label="Password" name="password" type="password" autoComplete="current-password" required autoFocus />
  )
  const button = (
    <Button type="submit" variant={danger ? "danger" : "primary"} disabled={working || disabled}>
      {working ? busy : submit}
    </Button>
  )

  return (
    <form className="password-form" onSubmit={send}>
      <input type="hidden" name="username" autoComplete="username" value={email} />
      {inline ? (
        <div className="password-inline">
          {field}
          {button}
        </div>
      ) : (
        field
      )}
      {children}
      {message && <ErrorMessage>{message}</ErrorMessage>}
      {!inline && (
        <div className="actions">
          {button}
          {onCancel && (
            <Button variant="plain" onClick={onCancel} disabled={working}>
              Cancel
            </Button>
          )}
        </div>
      )}
    </form>
  )
}
