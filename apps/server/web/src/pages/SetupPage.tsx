/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { type FormEvent, useEffect, useId, useRef, useState } from "react"
import { setUp, type SetupResult } from "../api.ts"
import { Button } from "../components/Button.tsx"
import { Card } from "../components/Card.tsx"
import { CheckRows } from "../components/CheckRows.tsx"
import { ErrorMessage } from "../components/ErrorMessage.tsx"
import { Note } from "../components/Note.tsx"
import { PageHeading } from "../components/PageHeading.tsx"
import { Steps } from "../components/Steps.tsx"
import { TextField } from "../components/TextField.tsx"
import { loginKey } from "../password/index.ts"
import { isShortPassword, MIN_PASSWORD_LENGTH } from "../password/rules.ts"
import { withLoginKey } from "../signIn.ts"
import { tooManyAttempts } from "../tooManyAttempts.ts"

const STEPS = ["Welcome", "Account"]

function messageFor(result: Exclude<SetupResult, { kind: "ok" | "wrongToken" }>): string {
  switch (result.kind) {
    case "alreadySetUp":
      return "This server was already set up. Reload the page to sign in."
    case "limited":
      return tooManyAttempts(result.retryAfterSeconds)
    case "failed":
      return "Setting up didn't work. Try again."
  }
}

type Props = { needsToken: boolean; version?: string; onDone: () => void }

export function SetupPage({ needsToken, version, onDone }: Props) {
  const [step, setStep] = useState(0)
  const [token, setToken] = useState("")
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const headings = [useRef<HTMLHeadingElement>(null), useRef<HTMLHeadingElement>(null)]
  const [accountId, historyId] = [useId(), useId()]

  useEffect(() => headings[step].current?.focus(), [step])

  function welcomeDone(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setMessage(null)
    setStep(1)
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const field = (name: string) => String(form.get(name) ?? "")
    const [email, password] = [field("email"), field("password")]
    if (isShortPassword(password)) {
      setMessage(`Use at least ${MIN_PASSWORD_LENGTH} characters for the password.`)
      return
    }
    setBusy(true)
    setMessage(null)
    const result = await withLoginKey(email, password, loginKey, (key) =>
      setUp({ name: field("name"), email, loginKey: key, token })
    )
    setBusy(false)
    if (result.kind === "ok") onDone()
    else if (result.kind === "wrongToken") {
      setMessage("Wrong setup token.")
      setStep(0)
    } else setMessage(messageFor(result))
  }

  const secure = window.isSecureContext

  return (
    <>
      <form className="content" onSubmit={welcomeDone} hidden={step !== 0}>
        <Steps label="Setup steps" steps={STEPS} current={0} />
        <PageHeading
          ref={headings[0]}
          title="Welcome to Colota Server"
          subtitle="This server is new. Next you create the first account. It manages the server and can invite others."
        />
        <CheckRows
          label="This server"
          checks={[
            { label: "Address", value: location.origin, ok: secure },
            ...(version ? [{ label: "Version", value: version, ok: true }] : []),
            { label: "Database", value: "Connected", ok: true }
          ]}
        />
        {!secure && <ErrorMessage>Setting up needs HTTPS. Open this page through your HTTPS address.</ErrorMessage>}
        {needsToken ? (
          <Card tight>
            <TextField
              label="Setup token"
              name="token"
              type="password"
              autoComplete="one-time-code"
              placeholder="Setup token"
              required
              value={token}
              onChange={(event) => setToken(event.target.value)}
              hint={
                <>
                  This server asks for a setup token. It is the value you set as <code>COLOTA_SETUP_TOKEN</code> when
                  you installed it.
                </>
              }
            />
          </Card>
        ) : (
          <Note>
            Until setup is done, anyone who opens this address can create the first account. Finish now, before you
            share the address or open it to the internet.
          </Note>
        )}
        {message && <ErrorMessage>{message}</ErrorMessage>}
        <div className="actions">
          <Button type="submit" disabled={!secure}>
            Continue
          </Button>
        </div>
      </form>
      <form className="content" onSubmit={submit} hidden={step !== 1}>
        <Steps label="Setup steps" steps={STEPS} current={1} />
        <PageHeading
          ref={headings[1]}
          title="Your account"
          subtitle="You use it to sign in, manage the server and invite others."
        />
        <Card aria-labelledby={accountId}>
          <h2 id={accountId}>Admin account</h2>
          <div className="fields">
            <TextField label="Name" name="name" autoComplete="name" required maxLength={100} />
            <TextField label="Email" name="email" type="email" autoComplete="username" required />
            <TextField
              label="Password"
              name="password"
              type="password"
              autoComplete="new-password"
              required
              minLength={MIN_PASSWORD_LENGTH}
              hint={`At least ${MIN_PASSWORD_LENGTH} characters.`}
            />
          </div>
        </Card>
        <Card tight aria-labelledby={historyId}>
          <h2 id={historyId}>Your password also unlocks your history</h2>
          <p className="card-text">
            Your locations are stored encrypted. Your password opens them in the browser, so a password manager can keep
            it for you.
          </p>
        </Card>
        {message && <ErrorMessage>{message}</ErrorMessage>}
        <div className="actions">
          <Button type="submit" disabled={busy || !secure}>
            {busy ? "Setting up…" : "Continue"}
          </Button>
        </div>
      </form>
    </>
  )
}
