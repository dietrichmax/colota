/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { useCallback, useEffect, useRef, useState } from "react"
import { listDevices, readAccount } from "../api.ts"
import { Button } from "../components/Button.tsx"
import { Card } from "../components/Card.tsx"
import { Checkbox } from "../components/Checkbox.tsx"
import { Facts } from "../components/Facts.tsx"
import { LockIcon } from "../components/icons.tsx"
import { Logo } from "../components/Logo.tsx"
import { PageHeading } from "../components/PageHeading.tsx"
import { PasswordForm } from "../components/PasswordForm.tsx"
import { PhoneUnlock } from "../components/PhoneUnlock.tsx"
import { keepUnlocked, reopen } from "../history/keepUnlocked.ts"
import { unlock, type UnlockResult } from "../history/unlock.ts"
import { passwordKeys } from "../password/index.ts"
import { passwordMessage } from "../passwordMessage.ts"
import { IDLE_MINUTES } from "../useIdleLock.ts"
import { useLoad } from "../useLoad.ts"

const SERVER_CAN_READ = "https://colota.app/docs/integrations/colota-server-reference/#what-the-server-can-read"

const NOT_SET_UP =
  "Your phone hasn't set up password unlock yet. Open Colota on your phone. It asks for your password once."

const FORGOT = "Forgot your password? Unlock with your phone, or ask an admin of this server for a reset link."

function messageFor(result: Exclude<UnlockResult, { kind: "ok" }>): string {
  switch (result.kind) {
    case "none":
      return NOT_SET_UP
    case "stale":
      return "This password doesn't open your history. Open Colota on your phone to set up password unlock again."
    default:
      return passwordMessage(result, "Unlocking")
  }
}

type Props = {
  email: string
  /**
   * Whether this tab showed a day before it locked, which shows the dialog over the locked history; which day stays
   * unsaid to whoever sits at it now.
   */
  returning: boolean
  onUnlocked: (recoveryKey: Uint8Array, kept: boolean) => void
  onAddPhone: () => void
}

export function UnlockPage({ email, returning, onUnlocked, onAddPhone }: Props) {
  // A failed load shows the form, which tells the reason when it is used.
  const { data: account, failed, reload } = useLoad(readAccount)
  const mounted = useRef(true)
  const { data: devices } = useLoad(listDevices)
  const [keep, setKeep] = useState(false)
  // Read when an answer arrives, so ticking the box doesn't make the phone code again.
  const keepRef = useRef(false)
  const [reopening, setReopening] = useState(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  useEffect(() => {
    reopen(email).then((key) => {
      if (!mounted.current) key?.fill(0)
      else if (key) onUnlocked(key, true)
      else setReopening(false)
    })
  }, [email, onUnlocked])

  const finish = useCallback(
    async (recoveryKey: Uint8Array): Promise<string | null> => {
      const kept = keepRef.current
      if (kept && !(await keepUnlocked(email, recoveryKey))) {
        recoveryKey.fill(0)
        return "This browser couldn't stay unlocked. Try again, or unlock without keeping it."
      }
      // Signing out or leaving meanwhile must not hand the key to whoever uses the tab next.
      if (mounted.current) onUnlocked(recoveryKey, kept)
      else recoveryKey.fill(0)
      return null
    },
    [email, onUnlocked]
  )

  async function submit(password: string): Promise<string | null> {
    const result = await unlock(email, password, passwordKeys)
    return result.kind === "ok" ? finish(result.recoveryKey) : messageFor(result)
  }

  if (reopening || (account === undefined && !failed)) return null

  const checkbox = (
    <Checkbox
      label="Keep unlocked on this computer"
      hint={`For 7 days. Anyone who uses this browser in that time can see your history. Otherwise it locks after ${IDLE_MINUTES} minutes without use.`}
      checked={keep}
      onChange={(event) => {
        keepRef.current = event.target.checked
        setKeep(event.target.checked)
      }}
    />
  )
  // A failed account read shows the password form alone, which tells the reason when it is used.
  const form = (
    <>
      <PasswordForm email={email} submit="Unlock" busy="Unlocking…" onSubmit={submit} inline>
        {account && (
          <PhoneUnlock
            account={account}
            phone={devices?.find((device) => device.recording)?.name ?? null}
            onUnlocked={finish}
            compact={returning}
          />
        )}
        {checkbox}
      </PasswordForm>
      <p className="card-text">{FORGOT}</p>
    </>
  )

  if (returning) {
    return (
      <Card role="region" aria-labelledby="locked-title">
        <div className="locked-title">
          <span className="locked-badge">
            <LockIcon />
          </span>
          <div>
            <h2 id="locked-title">Your history is locked</h2>
            <p className="card-text">Signed in as {email}</p>
          </div>
        </div>
        {account === null ? (
          <>
            <p className="card-text">
              Your history comes from Colota on your phone. Pairing it creates the keys that encrypt your history.
            </p>
            <div className="actions">
              <Button onClick={onAddPhone}>Add a phone</Button>
            </div>
          </>
        ) : account && !account.unlockable ? (
          <>
            <p className="card-text">{NOT_SET_UP}</p>
            <div className="actions">
              <Button onClick={reload}>Check again</Button>
            </div>
          </>
        ) : (
          <>
            <p className="card-text">Your phone keeps recording. After unlocking you are back where you were.</p>
            {form}
          </>
        )}
      </Card>
    )
  }

  if (account === null) {
    return (
      <div className="alone">
        <PageHeading
          title="Connect your phone"
          subtitle="Your history comes from Colota on your phone. Pairing it creates the keys that encrypt your history."
        />
        <div className="actions">
          <Button onClick={onAddPhone}>Add a phone</Button>
        </div>
      </div>
    )
  }

  if (account && !account.unlockable) {
    return (
      <div className="alone">
        <PageHeading title="Unlock your history" subtitle={NOT_SET_UP} />
        <div className="actions">
          <Button onClick={reload}>Check again</Button>
        </div>
      </div>
    )
  }

  return (
    <div className="split unlock">
      <div className="unlock-intro">
        <div className="brand">
          <Logo />
          <span>Colota Server</span>
        </div>
        <PageHeading
          title="Unlock your history"
          subtitle={`Signed in as ${email}. Your history is locked. Unlock it to see your map.`}
        />
        <Facts>
          {"Your phone keeps recording while your history is locked."}
          <>
            Your history is stored encrypted on the server.{" "}
            <a href={SERVER_CAN_READ} target="_blank" rel="noreferrer">
              What the server can read
            </a>
          </>
        </Facts>
      </div>
      <Card>{form}</Card>
    </div>
  )
}
