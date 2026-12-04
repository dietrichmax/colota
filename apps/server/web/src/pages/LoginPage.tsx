/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { type FormEvent, useState } from "react"
import type { LoginResult } from "../api.ts"
import { Button } from "../components/Button.tsx"
import { Card } from "../components/Card.tsx"
import { ErrorMessage } from "../components/ErrorMessage.tsx"
import { PageHeading } from "../components/PageHeading.tsx"
import { TextField } from "../components/TextField.tsx"
import { loginKey } from "../password/index.ts"
import { signIn } from "../signIn.ts"

function messageFor(result: Exclude<LoginResult, { kind: "ok" }>): string {
  switch (result.kind) {
    case "wrong":
      return "Wrong email or password."
    case "limited": {
      const minutes = Math.ceil(result.retryAfterSeconds / 60)
      return minutes <= 1
        ? "Too many attempts. Try again in a minute."
        : `Too many attempts. Try again in ${minutes} minutes.`
    }
    case "failed":
      return "Signing in didn't work. Try again."
  }
}

export function LoginPage({ onSignedIn }: { onSignedIn: () => void }) {
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    setBusy(true)
    setMessage(null)
    const result = await signIn(String(form.get("email")), String(form.get("password")), loginKey)
    setBusy(false)
    if (result.kind === "ok") onSignedIn()
    else setMessage(messageFor(result))
  }

  return (
    <>
      <PageHeading title="Sign in" />
      {!window.isSecureContext && (
        <ErrorMessage>Signing in needs HTTPS. Open this page through your HTTPS address.</ErrorMessage>
      )}
      <form onSubmit={submit}>
        <Card>
          <TextField label="Email" name="email" type="email" autoComplete="username" required />
          <TextField label="Password" name="password" type="password" autoComplete="current-password" required />
          {message && <ErrorMessage>{message}</ErrorMessage>}
          <div className="actions">
            <Button type="submit" disabled={busy}>
              {busy ? "Signing in…" : "Sign in"}
            </Button>
          </div>
        </Card>
      </form>
    </>
  )
}
