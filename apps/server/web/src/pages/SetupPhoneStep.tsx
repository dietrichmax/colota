/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { useEffect, useRef, useState } from "react"
import { type Account, cancelPairing, createPairing, type Device, readAccount } from "../api.ts"
import { Button } from "../components/ui/Button.tsx"
import { Card } from "../components/ui/Card.tsx"
import { CheckRows } from "../components/features/setup/CheckRows.tsx"
import { InstallLinks } from "../components/features/devices/InstallLinks.tsx"
import { LoopbackNote } from "../components/features/devices/LoopbackNote.tsx"
import { PageHeading } from "../components/ui/PageHeading.tsx"
import { PairingCard } from "../components/features/devices/PairingCard.tsx"
import { PasswordForm } from "../components/ui/PasswordForm.tsx"
import { Steps } from "../components/ui/Steps.tsx"
import { loginKey } from "../password/index.ts"
import { onlyThisComputer, pairingLink } from "../utils/pairingLink.ts"
import { passwordMessage } from "../utils/passwordMessage.ts"
import { withLoginKey } from "../utils/signIn.ts"
import type { Waiting } from "../hooks/useNewPhone.ts"
import { usePoll } from "../hooks/usePoll.ts"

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
      ) : (
        <>
          {!paired && (
            <p className="card-text">
              You need the Colota app on your phone. Install it from <InstallLinks />.
            </p>
          )}
          {!paired && asking !== false && (
            <Card tight>
              <p className="card-text">{asking || "Enter your password to show a new code."}</p>
              <PasswordForm email={email} submit="Show code" busy="Creating…" onSubmit={createWithPassword} />
            </Card>
          )}
          {!paired && asking === false && !code && (
            <Card tight>
              <p role="status">Creating the code…</p>
            </Card>
          )}
          {!paired && asking === false && code && (
            <PairingCard
              link={code.link}
              waiting={code.waiting}
              onPaired={setPaired}
              onNewCode={() => {
                setCode(null)
                setAsking("")
              }}
            />
          )}
          <CheckRows
            label="Status"
            checks={[
              paired
                ? { label: "Phone", value: `${paired.name} is paired`, ok: true }
                : { label: "Phone", value: "Waiting" },
              account
                ? { label: "Recovery key", value: "Created on the phone", ok: true }
                : { label: "Recovery key", value: "Not yet" },
              ready
                ? { label: "Password unlock", value: "Ready", ok: true }
                : { label: "Password unlock", value: "Not yet" }
            ]}
          />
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
