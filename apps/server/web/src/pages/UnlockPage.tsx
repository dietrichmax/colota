/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { type ReactNode, useCallback, useEffect, useRef, useState } from "react"
import { readAccount } from "../api/account.ts"
import { listDevices } from "../api/devices.ts"
import { Button } from "../components/ui/Button.tsx"
import { Header } from "../components/ui/Header.tsx"
import { PageHeading } from "../components/ui/PageHeading.tsx"
import { PasswordForm } from "../components/ui/PasswordForm.tsx"
import { KeepUnlocked } from "../components/features/history/KeepUnlocked.tsx"
import { PhoneUnlock } from "../components/features/history/PhoneUnlock.tsx"
import { keepUnlocked, reopen } from "../history/keepUnlocked.ts"
import { NOT_SET_UP, unlock, unlockMessage } from "../history/unlock.ts"
import { passwordKeys } from "../password/index.ts"
import { useLoad } from "../hooks/useLoad.ts"
import { useMounted } from "../hooks/useMounted.ts"

const SERVER_CAN_READ = "https://colota.app/docs/integrations/colota-server-reference/#what-the-server-can-read"

type Props = {
  email: string
  /** Whether this tab showed a day before it locked; which day stays unsaid to whoever sits at it now. */
  returning: boolean
  /** On a phone, beside the logo. */
  accountMenu?: ReactNode
  onUnlocked: (recoveryKey: Uint8Array, kept: boolean) => void
  onAddPhone: () => void
}

export function UnlockPage({ email, returning, accountMenu, onUnlocked, onAddPhone }: Props) {
  // A failed load shows the form, which tells the reason when it is used.
  const { data: account, failed, reload } = useLoad(readAccount)
  const mounted = useMounted()
  const { data: devices } = useLoad(listDevices)
  const [keep, setKeep] = useState(false)
  // Read when an answer arrives, so ticking the box doesn't make the phone code again.
  const keepRef = useRef(false)
  const [reopening, setReopening] = useState(true)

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
    return result.kind === "ok" ? finish(result.recoveryKey) : unlockMessage(result)
  }

  // A failed account read shows the password form alone, which tells the reason when it is used.
  const title = returning ? "Your history is locked" : "Unlock your history"
  const page =
    reopening || (account === undefined && !failed) ? null : account === null ? (
      <>
        <PageHeading
          title="Connect your phone"
          subtitle="Your history comes from Colota on your phone. Pairing it creates the keys that encrypt your history."
        />
        <div className="actions">
          <Button onClick={onAddPhone}>Add a phone</Button>
        </div>
      </>
    ) : account && !account.unlockable ? (
      <>
        <PageHeading title={title} subtitle={NOT_SET_UP} />
        <div className="actions">
          <Button onClick={reload}>Check again</Button>
        </div>
      </>
    ) : (
      <>
        <PageHeading
          title={title}
          subtitle={`Signed in as ${email}. ${returning ? "After unlocking you are back where you were." : "Your phone keeps recording while your history is locked."}`}
        />
        <PasswordForm email={email} submit="Unlock" busy="Unlocking…" onSubmit={submit} page>
          <KeepUnlocked
            checked={keep}
            onChange={(checked) => {
              keepRef.current = checked
              setKeep(checked)
            }}
          />
        </PasswordForm>
        {account && (
          <PhoneUnlock
            account={account}
            phone={devices?.find((device) => device.recording)?.name ?? null}
            onUnlocked={finish}
          />
        )}
        <p className="side-note">
          Forgot your password? Unlock with your phone, or ask an admin of this server for a reset link.
        </p>
        {!returning && (
          <a className="button plain" href={SERVER_CAN_READ} target="_blank" rel="noreferrer">
            What the server can read
          </a>
        )}
      </>
    )

  return (
    <div className="locked gate">
      {!returning && (page || accountMenu) && <Header>{accountMenu}</Header>}
      {page}
    </div>
  )
}
