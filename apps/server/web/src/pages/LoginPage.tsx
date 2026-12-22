/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { type FormEvent, useState } from "react"
import { type LoginResult, readSetupStatus } from "../api.ts"
import { ResetByMail, ResetHint } from "../components/features/account/ForgotPassword.tsx"
import { KeepUnlocked } from "../components/features/history/KeepUnlocked.tsx"
import { Button } from "../components/ui/Button.tsx"
import { Card } from "../components/ui/Card.tsx"
import { ErrorMessage } from "../components/ui/ErrorMessage.tsx"
import { PageHeading } from "../components/ui/PageHeading.tsx"
import { TextField } from "../components/ui/TextField.tsx"
import { keepUnlocked } from "../history/keepUnlocked.ts"
import { useMounted } from "../hooks/useMounted.ts"
import { passwordKeys } from "../password/index.ts"
import { signIn } from "../utils/signIn.ts"
import { tooManyAttempts } from "../utils/tooManyAttempts.ts"

function messageFor(result: Exclude<LoginResult, { kind: "ok" }>): string {
  switch (result.kind) {
    case "wrong":
      return "Wrong email or password."
    case "limited":
      return tooManyAttempts(result.retryAfterSeconds)
    case "failed":
      return "Signing in didn't work. Try again."
  }
}

type Props = {
  /** Null when the history didn't open, which leaves it to the unlock page. */
  onSignedIn: (recoveryKey: Uint8Array | null, kept: boolean) => void
}

export function LoginPage({ onSignedIn }: Props) {
  const mounted = useMounted()
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const [email, setEmail] = useState("")
  const [keep, setKeep] = useState(false)
  const [forgot, setForgot] = useState<"hint" | "mail" | null>(null)

  // A failed read shows the way through an admin.
  async function openForgot() {
    if (forgot) return setForgot(null)
    const mails = await readSetupStatus().then(
      (status) => status.resetByMail === true,
      () => false
    )
    setForgot(mails ? "mail" : "hint")
  }

  if (forgot === "mail") return <ResetByMail email={email} onBack={() => setForgot(null)} />

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    setBusy(true)
    setMessage(null)
    const typed = String(form.get("email"))
    const result = await signIn(typed, String(form.get("password")), passwordKeys)
    if (result.kind !== "ok") {
      setBusy(false)
      return setMessage(messageFor(result))
    }
    const { recoveryKey } = result
    // A browser that can't keep the key still opens the history and locks it after the idle time.
    const kept = keep && mounted.current && recoveryKey !== null && (await keepUnlocked(typed, recoveryKey))
    setBusy(false)
    if (mounted.current) return onSignedIn(recoveryKey, kept)
    // Leaving meanwhile must not hand the key to whoever uses the tab next.
    recoveryKey?.fill(0)
    onSignedIn(null, false)
  }

  return (
    <>
      <PageHeading title="Sign in" />
      {!window.isSecureContext && (
        <ErrorMessage>Signing in needs HTTPS. Open this page through your HTTPS address.</ErrorMessage>
      )}
      <form onSubmit={submit}>
        <Card>
          <TextField
            label="Email"
            name="email"
            type="email"
            autoComplete="username"
            required
            value={email}
            onChange={(event) => setEmail(event.target.value)}
          />
          <TextField label="Password" name="password" type="password" autoComplete="current-password" required />
          <KeepUnlocked checked={keep} onChange={setKeep} disabled={busy} />
          {message && <ErrorMessage>{message}</ErrorMessage>}
          <div className="actions">
            <Button type="submit" disabled={busy}>
              {busy ? "Signing in…" : "Sign in"}
            </Button>
            <Button variant="plain" aria-expanded={forgot === "hint"} onClick={openForgot}>
              Forgot password?
            </Button>
          </div>
          {forgot === "hint" && <ResetHint email={email} />}
        </Card>
      </form>
    </>
  )
}
