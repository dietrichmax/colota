/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { useEffect, useState } from "react"
import { type Account, readUnlockAnswer, SignedOut } from "../../../api.ts"
import { newPhoneCode, openPhoneAnswer, type PhoneCode } from "../../../history/phoneUnlock.ts"
import { keyCheckOf } from "../../../history/unlock.ts"
import { usePageVisible } from "../../../hooks/usePageVisible.ts"
import { Button } from "../../ui/Button.tsx"
import { QrCode } from "../../ui/QrCode.tsx"
import "./PhoneUnlock.css"

const POLL_MS = 2000
/** The server's 120 s, so a session that ended meanwhile stops polling too. */
const CODE_MS = 120_000

type State = { kind: "making" } | { kind: "waiting"; text: string } | { kind: "ended"; message: string }

const EXPIRED = "The code expired before your phone answered."

type Props = {
  account: Account
  /** The recording phone's name, as the user named it when pairing. */
  phone: string | null
  /** Resolves with the message to show, or null when it worked. */
  onUnlocked: (recoveryKey: Uint8Array) => Promise<string | null>
  onSignedOut: () => void
  /** The smaller code of the dialog over the locked history. */
  compact?: boolean
}

/** A one-time code a phone of the same account scans to open the history here, without the password. */
export function PhoneUnlock({ account, phone, onUnlocked, onSignedOut, compact }: Props) {
  const [round, setRound] = useState(0)
  const [state, setState] = useState<State>({ kind: "making" })
  // Tabs of one session share one code, so only the shown tab holds it and a tab shown again makes a new one.
  const visible = usePageVisible()

  useEffect(() => {
    if (!visible) return setState({ kind: "making" })
    let mounted = true
    let polling = true
    let code: PhoneCode | null = null
    let timer: ReturnType<typeof setInterval> | undefined
    let expiry: ReturnType<typeof setTimeout> | undefined
    const stop = () => {
      polling = false
      clearInterval(timer)
      clearTimeout(expiry)
    }
    const end = (message: string) => {
      stop()
      code?.key.fill(0)
      if (mounted) setState({ kind: "ended", message })
    }
    async function take(sealed: string) {
      stop()
      const key = await openPhoneAnswer(code!, sealed, keyCheckOf(account))
      code!.key.fill(0)
      if (!key) return end("Your phone's answer doesn't open your history. Try a new code.")
      // Signing out or leaving meanwhile must not hand the key to whoever uses the tab next.
      if (!mounted) return key.fill(0)
      const failed = await onUnlocked(key)
      if (failed) end(failed)
    }
    async function poll() {
      const answer = await readUnlockAnswer(code!.id).catch((error) => {
        if (polling && error instanceof SignedOut) {
          stop()
          onSignedOut()
        }
        return null
      })
      if (!polling || !answer || answer.kind === "waiting") return
      if (answer.kind === "gone") end(EXPIRED)
      else await take(answer.sealed)
    }

    setState({ kind: "making" })
    newPhoneCode().then(
      (made) => {
        if (!mounted) return made.key.fill(0)
        code = made
        setState({ kind: "waiting", text: made.text })
        timer = setInterval(poll, POLL_MS)
        expiry = setTimeout(() => end(EXPIRED), CODE_MS)
      },
      (error) => {
        if (mounted && error instanceof SignedOut) onSignedOut()
        else end("The code couldn't be created. Try again.")
      }
    )
    return () => {
      mounted = false
      stop()
      code?.key.fill(0)
    }
  }, [round, visible, account, onUnlocked, onSignedOut])

  return (
    <div className={compact ? "phone-unlock compact" : "phone-unlock"}>
      <div className="phone-unlock-code">
        {state.kind === "waiting" && <QrCode text={state.text} label="QR code to unlock from your phone" margin={2} />}
        {state.kind === "ended" && (
          <Button variant="plain" onClick={() => setRound((n) => n + 1)}>
            New code
          </Button>
        )}
      </div>
      <div className="phone-unlock-text">
        <p className="phone-unlock-title">Or unlock from your phone</p>
        <p className="card-text" role="status">
          {state.kind === "ended"
            ? state.message
            : `Scan this code with ${phone ? `your ${phone}'s` : "your phone's"} camera.`}
        </p>
      </div>
    </div>
  )
}
