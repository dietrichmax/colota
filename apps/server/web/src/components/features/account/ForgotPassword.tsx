/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { type FormEvent, useState } from "react"
import { readSetupStatus } from "../../../api/setup.ts"
import { requestReset } from "../../../api/users.ts"
import { tooManyAttempts } from "../../../utils/tooManyAttempts.ts"
import { Button } from "../../ui/Button.tsx"
import { CopyBox } from "../../ui/CopyBox.tsx"
import { ErrorMessage } from "../../ui/ErrorMessage.tsx"
import { PageHeading } from "../../ui/PageHeading.tsx"
import { TextField } from "../../ui/TextField.tsx"
import { resetCommand } from "./resetCommand.ts"

/** How Forgot password? goes on: `hint` below it, `mail` in place of the page. */
export function useForgotPassword() {
  const [forgot, setForgot] = useState<"hint" | "mail" | null>(null)
  const closeForgot = () => setForgot(null)

  // A failed read shows the way through an admin.
  async function openForgot() {
    if (forgot) return closeForgot()
    const mails = await readSetupStatus().then(
      (status) => status.resetByMail === true,
      () => false
    )
    setForgot(mails ? "mail" : "hint")
  }

  return { forgot, openForgot, closeForgot }
}

/** Without mail, the ways to a reset link: an admin, or the command on the server. */
export function ResetHint({ email }: { email: string }) {
  return (
    <>
      <p className="side-note">
        Ask an admin of this server for a reset link. They make one in Settings, Users. Running this server yourself? On
        the server, run:
      </p>
      <CopyBox text={resetCommand(email)} />
      <p className="side-note">
        Your history stays on the server. It opens again once Colota on your phone has taken the new password.
      </p>
    </>
  )
}

/** Asks the server to mail a reset link, which it answers the same whether an account uses the email or not. */
export function ResetByMail({ email: typed, onBack }: { email: string; onBack: () => void }) {
  const [email, setEmail] = useState(typed)
  const [busy, setBusy] = useState(false)
  const [sent, setSent] = useState(false)
  const [message, setMessage] = useState<string | null>(null)

  async function submit(event: FormEvent) {
    event.preventDefault()
    setBusy(true)
    setMessage(null)
    const result = await requestReset(email.trim())
    setBusy(false)
    if (result.kind === "ok") setSent(true)
    else
      setMessage(
        result.kind === "limited" ? tooManyAttempts(result.retryAfterSeconds) : "Sending didn't work. Try again."
      )
  }

  const back = (
    <Button variant="plain" onClick={onBack}>
      Back to sign in
    </Button>
  )

  if (sent) {
    return (
      <>
        <PageHeading
          title="Check your email"
          subtitle={`If an account uses ${email.trim()}, a reset link is on its way. It works once, for 1 hour.`}
        />
        <p className="side-note">Nothing came? Look in spam, or ask an admin of this server for a reset link.</p>
        {back}
      </>
    )
  }

  return (
    <>
      <PageHeading
        title="Reset your password"
        subtitle="Enter the email you sign in with. A link to set a new password goes there."
      />
      <form className="form-stack" onSubmit={submit}>
        <TextField
          label="Email"
          type="email"
          autoComplete="username"
          required
          autoFocus
          value={email}
          onChange={(event) => setEmail(event.target.value)}
        />
        {message && <ErrorMessage>{message}</ErrorMessage>}
        <div className="actions">
          <Button type="submit" disabled={busy}>
            {busy ? "Sending…" : "Send reset link"}
          </Button>
          {back}
        </div>
      </form>
    </>
  )
}
