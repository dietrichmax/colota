/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { type FormEvent, useEffect, useRef, useState } from "react"
import { setUp, type SetupResult } from "../api/setup.ts"
import { AccountFields, readAccount } from "../components/features/account/AccountFields.tsx"
import { Button } from "../components/ui/Button.tsx"
import { ErrorMessage } from "../components/ui/ErrorMessage.tsx"
import { PageHeading } from "../components/ui/PageHeading.tsx"
import { PasswordField } from "../components/ui/PasswordField.tsx"
import { Row, Rows } from "../components/ui/Rows.tsx"
import { Steps } from "../components/ui/Steps.tsx"
import { SetupCheckStep } from "./SetupCheckStep.tsx"
import { SetupHistoryStep } from "./SetupHistoryStep.tsx"
import { SetupPhoneStep } from "./SetupPhoneStep.tsx"
import { SetupRestore } from "./SetupRestore.tsx"
import { loginKey } from "../password/index.ts"
import { isShortPassword, SHORT_PASSWORD_MESSAGE } from "../password/rules.ts"
import { withLoginKey } from "../utils/signIn.ts"
import { tooManyAttempts } from "../utils/tooManyAttempts.ts"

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

  function open(step: number) {
    setMessage(null)
    setStep(step)
  }

  function welcomeDone(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    open(1)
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
          subtitle="This server is new. First you create the account that manages it. It can invite others later."
        />
        <Rows label="This server">
          <Row label="Address">
            <span className="row-value">{location.host}</span>
          </Row>
          {version && (
            <Row label="Version">
              <span className="row-value">{version}</span>
            </Row>
          )}
        </Rows>
        {!secure && <ErrorMessage>Setting up needs HTTPS. Open this page through your HTTPS address.</ErrorMessage>}
        {needsToken ? (
          <div className="form-stack">
            <PasswordField
              label="Setup token"
              name="token"
              autoComplete="one-time-code"
              value={token}
              onChange={(event) => setToken(event.target.value)}
              hint={
                <>
                  This server asks for a setup token. It is the value you set as <code>COLOTA_SETUP_TOKEN</code> when
                  you installed it.
                </>
              }
            />
          </div>
        ) : (
          <p className="side-note">
            Until setup is done, anyone who opens this address can create that account. Finish now, before you share the
            address or open it to the internet.
          </p>
        )}
        {message && <ErrorMessage>{message}</ErrorMessage>}
        <div className="actions">
          <Button type="submit" disabled={!secure}>
            Continue
          </Button>
          <Button variant="plain" disabled={!secure} onClick={openRestore}>
            Restore from a backup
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
        <AccountFields />
        {message && <ErrorMessage>{message}</ErrorMessage>}
        <div className="actions">
          <Button type="submit" disabled={busy || !secure}>
            {busy ? "Creating account…" : "Create account"}
          </Button>
          <Button variant="plain" disabled={busy} onClick={() => open(0)}>
            Back
          </Button>
        </div>
      </form>
    </>
  )
}
