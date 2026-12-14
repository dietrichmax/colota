/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { type FormEvent, useLayoutEffect, useRef, useState } from "react"
import { SignedOut } from "../../../api.ts"
import { changeLoginKeys } from "../../../password/changeLogin.ts"
import { passwordKeys } from "../../../password/index.ts"
import { Button } from "../../ui/Button.tsx"
import { Dialog } from "../../ui/Dialog.tsx"
import { ErrorMessage } from "../../ui/ErrorMessage.tsx"
import { NewPasswordField } from "../../ui/NewPasswordField.tsx"
import { Note } from "../../ui/Note.tsx"
import { TextField } from "../../ui/TextField.tsx"
import { type LoginField, loginChangeMessage, loginChangeProblem } from "./loginChangeText.ts"

type Props = {
  field: LoginField
  email: string
  /** Called with the email the account now signs in with, once the server took the change. */
  onChanged: (email: string) => Promise<void>
  onClose: () => void
  onSignedOut: () => void
}

/** Changes the email or the password, which both make the keys, so the browser wraps the recovery key again. */
export function ChangeLoginDialog({ field, email, onChanged, onClose, onSignedOut }: Props) {
  const ref = useRef<HTMLDialogElement>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useLayoutEffect(() => ref.current?.showModal(), [])

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const value = (name: string) => String(form.get(name) ?? "")
    const entered = { newEmail: value("newEmail"), newPassword: value("newPassword") }
    const problem = loginChangeProblem(field, email, entered)
    if (problem) return setError(problem)
    const password = value("password")
    const to =
      field === "email" ? { email: entered.newEmail.trim(), password } : { email, password: entered.newPassword }
    setBusy(true)
    setError(null)
    try {
      const result = await changeLoginKeys({ email, password }, to, passwordKeys)
      if (result.kind === "ok") {
        await onChanged(to.email.toLowerCase())
        ref.current?.close()
        return
      }
      setError(loginChangeMessage(result, field))
    } catch (failure) {
      if (failure instanceof SignedOut) return onSignedOut()
      setError(loginChangeMessage({ kind: "failed" }, field))
    }
    setBusy(false)
  }

  const current = (
    <TextField
      label={field === "email" ? "Password" : "Current password"}
      name="password"
      type="password"
      autoComplete="current-password"
      required
      autoFocus={field === "password"}
      hint={field === "email" ? "Your password stays the same." : undefined}
    />
  )

  return (
    <Dialog
      ref={ref}
      title={field === "email" ? "Change email" : "Change password"}
      subtitle={field === "email" ? `Now: ${email}` : undefined}
      onClose={onClose}
    >
      <form className="dialog-form" onSubmit={submit}>
        {field === "email" ? (
          <>
            <TextField label="New email" name="newEmail" type="email" autoComplete="username" required autoFocus />
            {current}
            <Note>
              Your history stays readable. Other browsers sign out, and you sign in with the new email from now on.
            </Note>
          </>
        ) : (
          <>
            <input type="hidden" name="username" autoComplete="username" value={email} />
            {current}
            <NewPasswordField name="newPassword" />
            <Note>Your history stays readable. Other browsers sign out, and your phones keep working.</Note>
          </>
        )}
        {error && <ErrorMessage>{error}</ErrorMessage>}
        <div className="actions">
          <Button variant="plain" onClick={() => ref.current?.close()} disabled={busy}>
            Cancel
          </Button>
          <Button type="submit" disabled={busy}>
            {busy ? "Changing…" : field === "email" ? "Change email" : "Change password"}
          </Button>
        </div>
      </form>
    </Dialog>
  )
}
