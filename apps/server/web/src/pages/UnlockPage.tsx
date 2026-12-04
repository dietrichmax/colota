/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { type FormEvent, useState } from "react"
import { Button } from "../components/Button.tsx"
import { Card } from "../components/Card.tsx"
import { ErrorMessage } from "../components/ErrorMessage.tsx"
import { PageHeading } from "../components/PageHeading.tsx"
import { TextField } from "../components/TextField.tsx"
import { unlock, type UnlockResult } from "../history/unlock.ts"
import { passwordKeys } from "../password/index.ts"
import { tooManyAttempts } from "../tooManyAttempts.ts"
import { IDLE_MINUTES } from "../useIdleLock.ts"

function messageFor(result: Exclude<UnlockResult, { kind: "ok" }>): string {
  switch (result.kind) {
    case "wrong":
      return "Wrong password."
    case "none":
      return "Your phone hasn't set up reading in the browser yet. Colota on your phone asks for your password to do it."
    case "stale":
      return "This password doesn't open your history. Open Colota on your phone to set up reading in the browser again."
    case "limited":
      return tooManyAttempts(result.retryAfterSeconds)
    case "failed":
      return "Unlocking didn't work. Try again."
  }
}

type Props = { email: string; onUnlocked: (recoveryKey: Uint8Array) => void; onBack: () => void }

export function UnlockPage({ email, onUnlocked, onBack }: Props) {
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const password = String(new FormData(event.currentTarget).get("password"))
    setBusy(true)
    setMessage(null)
    const result = await unlock(email, password, passwordKeys)
    setBusy(false)
    if (result.kind === "ok") onUnlocked(result.recoveryKey)
    else setMessage(messageFor(result))
  }

  return (
    <>
      <PageHeading
        title="Unlock your history"
        subtitle={`Your history is encrypted. Your password opens it in this tab until you close or reload it, or don't use it for ${IDLE_MINUTES} minutes.`}
      />
      <form onSubmit={submit}>
        <Card>
          <input type="hidden" name="username" autoComplete="username" value={email} />
          <TextField label="Password" name="password" type="password" autoComplete="current-password" required />
          {message && <ErrorMessage>{message}</ErrorMessage>}
          <div className="actions">
            <Button type="submit" disabled={busy}>
              {busy ? "Unlocking…" : "Unlock"}
            </Button>
            <Button variant="outlined" onClick={onBack} disabled={busy}>
              Back
            </Button>
          </div>
        </Card>
      </form>
    </>
  )
}
