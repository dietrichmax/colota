/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { type FormEvent, useState } from "react"
import { requestReset } from "../../../api.ts"
import { tooManyAttempts } from "../../../utils/tooManyAttempts.ts"
import { Button } from "../../ui/Button.tsx"
import { Card } from "../../ui/Card.tsx"
import { CopyButton } from "../../ui/CopyButton.tsx"
import { ErrorMessage } from "../../ui/ErrorMessage.tsx"
import { PageHeading } from "../../ui/PageHeading.tsx"
import { TextField } from "../../ui/TextField.tsx"
import { resetCommand } from "./resetCommand.ts"

/** Without mail, the ways to a reset link: an admin, or the command on the server. */
export function ResetHint({ email }: { email: string }) {
  const command = resetCommand(email)
  return (
    <>
      <p className="card-text">
        Ask an admin of this server for a reset link. They make one in Settings, Users. Running this server yourself? On
        the server, run:
      </p>
      <pre className="copy-text">{command}</pre>
      <CopyButton text={command} label="Copy" variant="plain" />
      <p className="card-text">
        Your history stays on the server, locked, until Colota on your phone takes the new password.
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
    <div className="actions">
      <Button variant="plain" onClick={onBack}>
        Back to sign in
      </Button>
    </div>
  )

  if (sent) {
    return (
      <>
        <PageHeading title="Check your email" />
        <Card>
          <p>If an account uses {email.trim()}, a reset link is on its way. It works once, for 1 hour.</p>
          <p className="card-text">Nothing came? Look in spam, or ask an admin of this server for a reset link.</p>
          {back}
        </Card>
      </>
    )
  }

  return (
    <>
      <PageHeading title="Reset your password" />
      <form onSubmit={submit}>
        <Card>
          <p>Enter the email you sign in with. A link to set a new password goes there.</p>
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
            <Button variant="plain" onClick={onBack}>
              Back to sign in
            </Button>
          </div>
        </Card>
      </form>
    </>
  )
}
