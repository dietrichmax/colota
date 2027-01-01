/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { useCallback, useEffect, useRef, useState } from "react"
import type { Account } from "../api/account.ts"
import { listDevices } from "../api/devices.ts"
import { ResetByMail, ResetHint, useForgotPassword } from "../components/features/account/ForgotPassword.tsx"
import { StaySignedIn } from "../components/features/account/StaySignedIn.tsx"
import { PhoneUnlock } from "../components/features/history/PhoneUnlock.tsx"
import { Button } from "../components/ui/Button.tsx"
import { PageHeading } from "../components/ui/PageHeading.tsx"
import { PasswordForm } from "../components/ui/PasswordForm.tsx"
import { keepUnlocked, reopen } from "../history/keepUnlocked.ts"
import { unlock, unlockMessage } from "../history/unlock.ts"
import { useLoad } from "../hooks/useLoad.ts"
import { useMounted } from "../hooks/useMounted.ts"
import { passwordKeys } from "../password/index.ts"

type Props = {
  email: string
  /** Missing when it couldn't be read, which leaves only the password. */
  account: Account | null | undefined
  onSignedIn: (recoveryKey: Uint8Array, kept: boolean) => void
  onOtherAccount: () => void
}

/** For a session whose history isn't open in this tab, as after a reload: the password or a phone opens it. */
export function SignInAgainPage({ email, account, onSignedIn, onOtherAccount }: Props) {
  const mounted = useMounted()
  const { data: devices } = useLoad(listDevices)
  const [keep, setKeep] = useState(false)
  // Read when an answer arrives, so ticking the box doesn't make the phone code again.
  const keepRef = useRef(false)
  const [reopening, setReopening] = useState(true)
  const { forgot, openForgot, closeForgot } = useForgotPassword()

  useEffect(() => {
    reopen(email).then((key) => {
      if (!mounted.current) key?.fill(0)
      else if (key) onSignedIn(key, true)
      else setReopening(false)
    })
  }, [email, onSignedIn])

  const finish = useCallback(
    async (recoveryKey: Uint8Array): Promise<string | null> => {
      const kept = keepRef.current
      if (kept && !(await keepUnlocked(email, recoveryKey))) {
        recoveryKey.fill(0)
        return "This browser couldn't stay signed in. Try again, or untick Stay signed in for 7 days."
      }
      // Signing out or leaving meanwhile must not hand the key to whoever uses the tab next.
      if (mounted.current) onSignedIn(recoveryKey, kept)
      else recoveryKey.fill(0)
      return null
    },
    [email, onSignedIn]
  )

  async function submit(password: string): Promise<string | null> {
    const result = await unlock(email, password, passwordKeys)
    return result.kind === "ok" ? finish(result.recoveryKey) : unlockMessage(result)
  }

  if (reopening) return null
  if (forgot === "mail") return <ResetByMail email={email} onBack={closeForgot} />

  return (
    <>
      <PageHeading title="Sign in again" subtitle={email} />
      <p className="card-text">Your password or your phone opens your history in this browser.</p>
      <PasswordForm email={email} submit="Sign in" busy="Signing in…" onSubmit={submit}>
        <StaySignedIn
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
      <div className="gate-links">
        <Button variant="plain" aria-expanded={forgot === "hint"} onClick={openForgot}>
          Forgot password?
        </Button>
        <Button variant="plain" onClick={onOtherAccount}>
          Use another account
        </Button>
      </div>
      {forgot === "hint" && <ResetHint email={email} />}
    </>
  )
}
