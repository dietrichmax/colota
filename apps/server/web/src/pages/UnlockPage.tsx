/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { useEffect, useRef } from "react"
import { readAccount } from "../api.ts"
import { Button } from "../components/Button.tsx"
import { Card } from "../components/Card.tsx"
import { CheckIcon } from "../components/icons.tsx"
import { PageHeading } from "../components/PageHeading.tsx"
import { PasswordForm } from "../components/PasswordForm.tsx"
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

type Props = { email: string; onUnlocked: (recoveryKey: Uint8Array) => void; onAddPhone: () => void }

export function UnlockPage({ email, onUnlocked, onAddPhone }: Props) {
  // A failed load shows the form, which tells the reason when it is used.
  const { data: account, failed, reload } = useLoad(readAccount)
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  async function submit(password: string): Promise<string | null> {
    const result = await unlock(email, password, passwordKeys)
    if (result.kind !== "ok") return messageFor(result)
    // Signing out or leaving meanwhile must not hand the key to whoever uses the tab next.
    if (mounted.current) onUnlocked(result.recoveryKey)
    else result.recoveryKey.fill(0)
    return null
  }

  if (account === undefined && !failed) return null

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
      <PageHeading
        title="Unlock your history"
        subtitle={`Signed in as ${email}. Your password opens your history in this tab until you close or reload it, or don't use it for ${IDLE_MINUTES} minutes.`}
      />
      <Card>
        <PasswordForm email={email} submit="Unlock" busy="Unlocking…" onSubmit={submit} inline />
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
