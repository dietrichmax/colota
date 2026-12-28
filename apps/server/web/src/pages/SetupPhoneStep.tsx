/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { type ReactNode, useEffect, useRef, useState } from "react"
import { type Account, readAccount } from "../api/account.ts"
import { cancelPairing, createPairing, type Device } from "../api/devices.ts"
import { Button } from "../components/ui/Button.tsx"
import { CheckIcon } from "../components/ui/icons.tsx"
import { InstallLinks } from "../components/features/devices/InstallLinks.tsx"
import { LoopbackNote } from "../components/features/devices/LoopbackNote.tsx"
import { PageHeading } from "../components/ui/PageHeading.tsx"
import { PairingCard } from "../components/features/devices/PairingCard.tsx"
import { PasswordForm } from "../components/ui/PasswordForm.tsx"
import { Row, Rows } from "../components/ui/Rows.tsx"
import { Steps } from "../components/ui/Steps.tsx"
import { loginKey } from "../password/index.ts"
import { onlyThisComputer, pairingLink } from "../utils/pairingLink.ts"
import { passwordMessage } from "../utils/passwordMessage.ts"
import { withLoginKey } from "../utils/signIn.ts"
import type { Waiting } from "../hooks/useNewPhone.ts"
import { usePoll } from "../hooks/usePoll.ts"
import "./SetupPhoneStep.css"

// Slower than the device list, since the session's reads are limited to 300 in 15 minutes.
const ACCOUNT_POLL_MS = 10_000

const unlockable = (account: Account | null) => account?.unlockable === true

type Code = { link: string; waiting: Waiting }

type Props = { email: string; takeKey: () => string | null; steps: string[]; onDone: () => void }

export function SetupPhoneStep({ email, takeKey, steps, onDone }: Props) {
  const heading = useRef<HTMLHeadingElement>(null)
  const started = useRef(false)
  const [code, setCode] = useState<Code | null>(null)
  const [asking, setAsking] = useState<string | false>(false)
  const [paired, setPaired] = useState<Device | null>(null)
  const local = onlyThisComputer(location.hostname)
  const account = usePoll(readAccount, paired !== null, ACCOUNT_POLL_MS, unlockable)
  const ready = account ? unlockable(account) : false

  async function create(key: string): Promise<string | null> {
    const result = await createPairing(key)
    if (result.kind !== "ok") return passwordMessage(result, "Creating the code")
    setCode({ link: pairingLink(location.origin, result.code), waiting: { known: new Set(), until: result.until } })
    setAsking(false)
    return null
  }

  async function createWithPassword(password: string): Promise<string | null> {
    const result = await withLoginKey(email, password, loginKey, create)
    return typeof result === "object" && result !== null ? passwordMessage(result, "Creating the code") : result
  }

  function leave() {
    if (code && !paired) void cancelPairing()
    onDone()
  }

  useEffect(() => {
    heading.current?.focus()
    if (local || started.current) return
    started.current = true
    // The login key from the account step makes the first code only; every later one asks for the password.
    const key = takeKey()
    if (key) create(key).then((failed) => failed && setAsking(failed))
    else setAsking("")
  }, [local, takeKey])

  const status = (
    <>
      {!paired && (
        <p className="card-text">
          No Colota yet? Install it from <InstallLinks />.
        </p>
      )}
      <Rows label="Status">
        <Status label="Phone" done={paired !== null}>
          {paired ? `${paired.name} is paired` : "waiting"}
        </Status>
        <Status label="Recovery key" done={Boolean(account)}>
          {account ? "created on the phone" : "not yet"}
        </Status>
        <Status label="Password unlock" done={ready}>
          {ready ? "ready" : "not yet"}
        </Status>
      </Rows>
    </>
  )

  return (
    <div className="content">
      <Steps label="Setup steps" steps={steps} current={steps.indexOf("Phone")} />
      <PageHeading
        ref={heading}
        title="Connect your phone"
        subtitle="Colota on your phone creates your recovery key and asks for your password once. Then your password opens your history here."
      />
      {local ? (
        <LoopbackNote />
      ) : code && !paired ? (
        <PairingCard
          link={code.link}
          waiting={code.waiting}
          onPaired={setPaired}
          onNewCode={() => {
            setCode(null)
            setAsking("")
          }}
        >
          {status}
        </PairingCard>
      ) : (
        <>
          {!paired &&
            (asking === false ? (
              <p role="status">Creating the code…</p>
            ) : (
              <>
                <p className="card-text">{asking || "Enter your password to show a new code."}</p>
                <PasswordForm email={email} submit="Show code" busy="Creating…" onSubmit={createWithPassword} />
              </>
            ))}
          {status}
        </>
      )}
      <div className="actions">
        <Button variant={ready ? "primary" : "secondary"} onClick={leave}>
          {ready ? "Continue" : "Skip for now"}
        </Button>
      </div>
    </div>
  )
}

function Status({ label, done, children }: { label: string; done: boolean; children: ReactNode }) {
  return (
    <Row label={label}>
      <span className={done ? "row-value setup-done" : "row-value"}>
        {done && <CheckIcon />} {children}
      </span>
    </Row>
  )
}
