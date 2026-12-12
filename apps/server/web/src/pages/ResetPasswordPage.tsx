/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { useCallback } from "react"
import { readResetEmail, type ResetRefusal, resetPassword } from "../api.ts"
import { Button } from "../components/ui/Button.tsx"
import { Card } from "../components/ui/Card.tsx"
import { ErrorMessage } from "../components/ui/ErrorMessage.tsx"
import { Facts } from "../components/ui/Facts.tsx"
import { Note } from "../components/ui/Note.tsx"
import { PageHeading } from "../components/ui/PageHeading.tsx"
import { PasswordForm } from "../components/ui/PasswordForm.tsx"
import { loginKey } from "../password/index.ts"
import { isShortPassword, SHORT_PASSWORD_MESSAGE } from "../password/rules.ts"
import { withLoginKey } from "../utils/signIn.ts"
import { tooManyAttempts } from "../utils/tooManyAttempts.ts"
import { useLoad } from "../hooks/useLoad.ts"

function messageFor(result: ResetRefusal, failed: string): string {
  switch (result.kind) {
    case "gone":
      return "This reset link doesn't work anymore. A link works once and for 1 hour, and only the newest one works, so ask for a new one."
    case "limited":
      return tooManyAttempts(result.retryAfterSeconds)
    case "failed":
      return `${failed} didn't work. Try again.`
  }
}

type Props = { token: string; signedInAs?: string; onDone: () => void; onCancel: () => void }

export function ResetPasswordPage({ token, signedInAs, onDone, onCancel }: Props) {
  const { data: found, reload } = useLoad(useCallback(() => readResetEmail(token), [token]))

  async function submit(password: string): Promise<string | null> {
    if (found?.kind !== "ok") return null
    if (isShortPassword(password)) return SHORT_PASSWORD_MESSAGE
    const result = await withLoginKey(found.email, password, loginKey, (key) => resetPassword(token, key))
    if (result.kind !== "ok") return messageFor(result, "Setting the password")
    onDone()
    return null
  }

  if (!found) return null

  if (found.kind !== "ok") {
    return (
      <div className="alone">
        <PageHeading title="Set a new password" />
        <ErrorMessage>{messageFor(found, "Opening the reset link")}</ErrorMessage>
        <div className="actions">
          {found.kind !== "gone" && <Button onClick={reload}>Try again</Button>}
          <Button variant="plain" onClick={onCancel}>
            Close
          </Button>
        </div>
      </div>
    )
  }

  return (
    <div className="split">
      <PageHeading
        title="Set a new password"
        subtitle={`For ${found.email}. Every browser signed in to this account is signed out.`}
      />
      <Card>
        {signedInAs && signedInAs !== found.email && (
          <Note>
            This browser is signed in as {signedInAs}. Continuing signs it in to {found.email} instead.
          </Note>
        )}
        {!window.isSecureContext && (
          <ErrorMessage>Setting a password needs HTTPS. Open the link through your HTTPS address.</ErrorMessage>
        )}
        <p className="card-text">Afterwards, check Devices & access in Settings and remove any phone you don't know.</p>
        <PasswordForm
          email={found.email}
          submit="Set password"
          busy="Setting password…"
          onSubmit={submit}
          onCancel={onCancel}
          newPassword
          disabled={!window.isSecureContext}
        />
      </Card>
      <Facts>
        {"Your phone keeps recording, and your history stays."}
        {"To read your history in the browser again, open Colota on your phone. It asks for the new password once."}
      </Facts>
    </div>
  )
}
