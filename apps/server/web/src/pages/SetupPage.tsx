/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { type FormEvent, useEffect, useRef, useState } from "react"
import { setUp, type SetupResult } from "../api.ts"
import { AccountCards, readAccount } from "../components/features/account/AccountCards.tsx"
import { Button } from "../components/ui/Button.tsx"
import { Card } from "../components/ui/Card.tsx"
import { CheckRows } from "../components/features/setup/CheckRows.tsx"
import { ErrorMessage } from "../components/ui/ErrorMessage.tsx"
import { LinkButton } from "../components/ui/LinkButton.tsx"
import { Note } from "../components/ui/Note.tsx"
import { PageHeading } from "../components/ui/PageHeading.tsx"
import { Steps } from "../components/ui/Steps.tsx"
import { TextField } from "../components/ui/TextField.tsx"
import { SetupCheckStep } from "./SetupCheckStep.tsx"
import { SetupHistoryStep } from "./SetupHistoryStep.tsx"
import { SetupPhoneStep } from "./SetupPhoneStep.tsx"
import { SetupRestore } from "./SetupRestore.tsx"
import { loginKey } from "../password/index.ts"
import { isShortPassword, SHORT_PASSWORD_MESSAGE } from "../password/rules.ts"
import { withLoginKey } from "../utils/signIn.ts"
import { tooManyAttempts } from "../utils/tooManyAttempts.ts"
import "./SetupPage.css"

const STEPS = ["Welcome", "Account", "Check", "Phone", "History"]

function messageFor(result: Exclude<SetupResult, { kind: "ok" | "wrongToken" }>): string {
  switch (result.kind) {
    case "busy":
      return "This server was set up meanwhile or is restoring a backup. Reload the page."
    case "limited":
      return tooManyAttempts(result.retryAfterSeconds)
    case "failed":
      return "Setting up didn't work. Try again."
  }
}

type Props = {
  needsToken: boolean
  version?: string
  /** A restore from the setup runs, so the page opens on it. */
  restoring: boolean
  /** True when the user chose to import another app's export next. */
  onDone: (importNext: boolean) => void
}

export function SetupPage({ needsToken, version, restoring, onDone }: Props) {
  const [step, setStep] = useState(0)
  const [restore, setRestore] = useState<"list" | "running" | null>(restoring ? "running" : null)
  const [token, setToken] = useState("")
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const [email, setEmail] = useState("")
  const key = useRef<string | null>(null)
  const headings = [useRef<HTMLHeadingElement>(null), useRef<HTMLHeadingElement>(null)]

  useEffect(() => headings[step]?.current?.focus(), [step])

  function welcomeDone(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setMessage(null)
    setStep(1)
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const { name, email, password } = readAccount(event.currentTarget)
    if (isShortPassword(password)) {
      setMessage(SHORT_PASSWORD_MESSAGE)
      return
    }
    setBusy(true)
    setMessage(null)
    const result = await withLoginKey(email, password, loginKey, (sent) => {
      key.current = sent
      return setUp({ name, email, loginKey: sent, token })
    })
    setBusy(false)
    if (result.kind === "ok") {
      setEmail(email)
      setStep(2)
    } else if (result.kind === "wrongToken") {
      setMessage("Wrong setup token.")
      setStep(0)
    } else setMessage(messageFor(result))
  }

  const secure = window.isSecureContext

  function openRestore() {
    if (needsToken && !token) {
      setMessage("Enter the setup token first.")
      return
    }
    setMessage(null)
    setRestore("list")
  }

  if (restore) {
    return (
      <SetupRestore
        token={token}
        running={restore === "running"}
        onBack={(why) => {
          setRestore(null)
          setMessage(why ?? null)
        }}
        onSignIn={() => onDone(false)}
      />
    )
  }

  if (step === 2) return <SetupCheckStep steps={STEPS} onDone={() => setStep(3)} />

  if (step === 3) {
    const takeKey = () => {
      const taken = key.current
      key.current = null
      return taken
    }
    return <SetupPhoneStep email={email} takeKey={takeKey} steps={STEPS} onDone={() => setStep(4)} />
  }

  if (step === 4) return <SetupHistoryStep steps={STEPS} onDone={onDone} />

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
            ...(version ? [{ label: "Version", value: version, ok: true }] : [])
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
          <LinkButton className="setup-restore-link" disabled={!secure} onClick={openRestore}>
            Restore from a backup
          </LinkButton>
        </div>
      </form>
      <form className="content" onSubmit={submit} hidden={step !== 1}>
        <Steps label="Setup steps" steps={STEPS} current={1} />
        <PageHeading
          ref={headings[1]}
          title="Your account"
          subtitle="You use it to sign in, manage the server and invite others."
        />
        <AccountCards title="Admin account" />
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
