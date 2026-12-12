/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { type FormEvent, useState } from "react"
import { acceptInvite, type AcceptResult } from "../api.ts"
import { AccountCards, readAccount } from "../components/features/account/AccountCards.tsx"
import { Button } from "../components/ui/Button.tsx"
import { ErrorMessage } from "../components/ui/ErrorMessage.tsx"
import { Note } from "../components/ui/Note.tsx"
import { PageHeading } from "../components/ui/PageHeading.tsx"
import { loginKey } from "../password/index.ts"
import { isShortPassword, SHORT_PASSWORD_MESSAGE } from "../password/rules.ts"
import { withLoginKey } from "../utils/signIn.ts"
import { tooManyAttempts } from "../utils/tooManyAttempts.ts"

function messageFor(result: Exclude<AcceptResult, { kind: "ok" }>): string {
  switch (result.kind) {
    case "gone":
      return "This invite link doesn't work anymore. A link works once and for 7 days, so ask for a new one."
    case "emailTaken":
      return "This email already has an account on this server. Sign in instead."
    case "limited":
      return tooManyAttempts(result.retryAfterSeconds)
    case "failed":
      return "Creating the account didn't work. Try again."
  }
}

type Props = { token: string; signedInAs?: string; onDone: () => void; onCancel: () => void }

export function AcceptInvitePage({ token, signedInAs, onDone, onCancel }: Props) {
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const { name, email, password } = readAccount(event.currentTarget)
    if (isShortPassword(password)) {
      setMessage(SHORT_PASSWORD_MESSAGE)
      return
    }
    setBusy(true)
    setMessage(null)
    const result = await withLoginKey(email, password, loginKey, (key) =>
      acceptInvite({ token, name, email, loginKey: key })
    )
    setBusy(false)
    if (result.kind === "ok") onDone()
    else setMessage(messageFor(result))
  }

  return (
    <form className="content" onSubmit={submit}>
      <PageHeading title="Join Colota Server" subtitle="You were invited. Create your account." />
      {!window.isSecureContext && (
        <ErrorMessage>Creating an account needs HTTPS. Open the link through your HTTPS address.</ErrorMessage>
      )}
      {signedInAs && (
        <Note>This browser is signed in as {signedInAs}. Continuing signs it in to the new account instead.</Note>
      )}
      <AccountCards title="Your account" />
      {message && <ErrorMessage>{message}</ErrorMessage>}
      <div className="actions">
        <Button type="submit" disabled={busy || !window.isSecureContext}>
          {busy ? "Creating account…" : "Continue"}
        </Button>
        <Button variant="plain" onClick={onCancel} disabled={busy}>
          Cancel
        </Button>
      </div>
    </form>
  )
}
