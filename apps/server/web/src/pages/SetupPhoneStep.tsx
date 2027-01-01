/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { type ReactNode, useEffect, useRef, useState } from "react"
import { type Account, readAccount } from "../api/account.ts"
import type { Device } from "../api/devices.ts"
import { Button } from "../components/ui/Button.tsx"
import { ErrorMessage } from "../components/ui/ErrorMessage.tsx"
import { CheckIcon } from "../components/ui/icons.tsx"
import { InstallLinks } from "../components/features/devices/InstallLinks.tsx"
import { LoopbackNote } from "../components/features/devices/LoopbackNote.tsx"
import { PageHeading } from "../components/ui/PageHeading.tsx"
import { PairingCard } from "../components/features/devices/PairingCard.tsx"
import { Row, Rows } from "../components/ui/Rows.tsx"
import { Steps } from "../components/ui/Steps.tsx"
import { onlyThisComputer } from "../utils/pairingLink.ts"
import { usePairingCode } from "../hooks/usePairingCode.ts"
import { usePoll } from "../hooks/usePoll.ts"
import "./SetupPhoneStep.css"

// Slower than the device list, since the session's reads are limited to 300 in 15 minutes.
const ACCOUNT_POLL_MS = 10_000

const unlockable = (account: Account | null) => account?.unlockable === true

type Props = { steps: string[]; onDone: () => void }

export function SetupPhoneStep({ steps, onDone }: Props) {
  const heading = useRef<HTMLHeadingElement>(null)
  const [paired, setPaired] = useState<Device | null>(null)
  const local = onlyThisComputer(location.hostname)
  const { state, create } = usePairingCode()
  const account = usePoll(readAccount, paired !== null, ACCOUNT_POLL_MS, unlockable)
  const ready = account ? unlockable(account) : false

  function newCode() {
    void create()
    // The button goes with the old code.
    heading.current?.focus()
  }

  useEffect(() => heading.current?.focus(), [])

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
      ) : state.kind === "code" && !paired ? (
        <PairingCard link={state.link} waiting={state.waiting} onPaired={setPaired} onNewCode={newCode}>
          {status}
        </PairingCard>
      ) : (
        <>
          {state.kind === "making" && <p role="status">Creating the code…</p>}
          {state.kind === "failed" && <ErrorMessage onRetry={create}>{state.message}</ErrorMessage>}
          {status}
        </>
      )}
      <div className="actions">
        <Button variant={ready ? "primary" : "secondary"} onClick={onDone}>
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
