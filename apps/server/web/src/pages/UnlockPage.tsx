/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { useEffect, useRef, useState } from "react"
import { readAccount } from "../api.ts"
import { Button } from "../components/Button.tsx"
import { Card } from "../components/Card.tsx"
import { Checkbox } from "../components/Checkbox.tsx"
import { CheckIcon } from "../components/icons.tsx"
import { PageHeading } from "../components/PageHeading.tsx"
import { PasswordForm } from "../components/PasswordForm.tsx"
import { keepUnlocked, reopen } from "../history/keepUnlocked.ts"
import { unlock, type UnlockResult } from "../history/unlock.ts"
import { passwordKeys } from "../password/index.ts"
import { passwordMessage } from "../passwordMessage.ts"
import { IDLE_MINUTES } from "../useIdleLock.ts"
import { useLoad } from "../useLoad.ts"
import "./UnlockPage.css"

const SERVER_CAN_READ = "https://colota.app/docs/integrations/colota-server-reference/#what-the-server-can-read"

const NOT_SET_UP =
  "Your phone hasn't set up reading in the browser yet. Open Colota on your phone. It asks for your password once."

function messageFor(result: Exclude<UnlockResult, { kind: "ok" }>): string {
  switch (result.kind) {
    case "none":
      return NOT_SET_UP
    case "stale":
      return "This password doesn't open your history. Open Colota on your phone to set up reading in the browser again."
    default:
      return passwordMessage(result, "Unlocking")
  }
}

type Props = {
  email: string
  /** Whether this tab showed a day before it locked; which one stays unsaid to whoever sits at it now. */
  returning: boolean
  onUnlocked: (recoveryKey: Uint8Array, kept: boolean) => void
  onAddPhone: () => void
}

export function UnlockPage({ email, returning, onUnlocked, onAddPhone }: Props) {
  // A failed load shows the form, which tells the reason when it is used.
  const { data: account, failed, reload } = useLoad(readAccount)
  const mounted = useRef(true)
  const [keep, setKeep] = useState(false)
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

  async function submit(password: string): Promise<string | null> {
    const result = await unlock(email, password, passwordKeys)
    if (result.kind !== "ok") return messageFor(result)
    if (keep && !(await keepUnlocked(email, result.recoveryKey))) {
      result.recoveryKey.fill(0)
      return "This browser couldn't stay unlocked. Try again, or unlock without keeping it."
    }
    // Signing out or leaving meanwhile must not hand the key to whoever uses the tab next.
    if (mounted.current) onUnlocked(result.recoveryKey, keep)
    else result.recoveryKey.fill(0)
    return null
  }

  if (reopening || (account === undefined && !failed)) return null

  if (account === null) {
    return (
      <div className="unlock-alone">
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
      <div className="unlock-alone">
        <PageHeading title="Unlock your history" subtitle={NOT_SET_UP} />
        <div className="actions">
          <Button onClick={reload}>Check again</Button>
        </div>
      </div>
    )
  }

  return (
    <div className="unlock">
      {returning ? (
        <PageHeading
          title="Your history is locked"
          subtitle={`Signed in as ${email}. After unlocking you are back where you were.`}
        />
      ) : (
        <PageHeading
          title="Unlock your history"
          subtitle={`Signed in as ${email}. Your password opens your history in this tab until you close or reload it, or don't use it for ${IDLE_MINUTES} minutes.`}
        />
      )}
      <Card>
        <PasswordForm email={email} submit="Unlock" busy="Unlocking…" onSubmit={submit} inline>
          <Checkbox
            label="Keep unlocked on this browser for 7 days"
            hint="It stays open after reloading or closing the tab, until you lock it or sign out. Use this only on a computer nobody else uses."
            checked={keep}
            onChange={(event) => setKeep(event.target.checked)}
          />
        </PasswordForm>
      </Card>
      <ul className="unlock-facts" role="list">
        <li>
          <CheckIcon />
          <span>Your phone keeps recording while your history is locked.</span>
        </li>
        <li>
          <CheckIcon />
          <span>
            Your history is stored encrypted on the server.{" "}
            <a href={SERVER_CAN_READ} target="_blank" rel="noreferrer">
              What the server can read
            </a>
          </span>
        </li>
      </ul>
    </div>
  )
}
