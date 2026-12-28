/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { useEffect, useState } from "react"
import { type Account, readUnlockAnswer } from "../api/account.ts"
import { newPhoneCode, openPhoneAnswer, type PhoneCode, waitForAnswer } from "../history/phoneUnlock.ts"
import { keyCheckOf } from "../history/unlock.ts"
import { usePageVisible } from "./usePageVisible.ts"

/** Scanned from the screen by a phone, or opened in Colota on the phone this browser runs on. */
type CodeWay = "scan" | "open"

type State = { kind: "making" } | { kind: "waiting"; text: string } | { kind: "ended"; message: string }

/**
 * A one-time code for a phone of the account and the wait for the phone's answer. `start` is the way before the first
 * `ask`, null for no code yet; every `ask` makes a new one. `onUnlocked` resolves with the message to show, or null when
 * it worked.
 */
export function usePhoneCode(
  account: Account,
  start: CodeWay | null,
  onUnlocked: (recoveryKey: Uint8Array) => Promise<string | null>
) {
  const [asked, setAsked] = useState<{ way: CodeWay } | null>(null)
  const way = asked?.way ?? start
  const [state, setState] = useState<State>({ kind: "making" })
  // Tabs of one session share one code, so only the shown tab holds one to scan and a tab shown again makes a new one.
  // One opened in Colota has to outlive the browser going behind it.
  const visible = usePageVisible()
  const active = way === "open" || (way === "scan" && visible)

  useEffect(() => {
    setState({ kind: "making" })
    if (!active) return
    let mounted = true
    let code: PhoneCode | null = null
    let wait: ReturnType<typeof waitForAnswer> | undefined
    const end = (message: string) => {
      code?.key.fill(0)
      if (mounted) setState({ kind: "ended", message })
    }
    async function take(sealed: string | null) {
      if (!sealed) return end("That took too long. Try again.")
      const key = await openPhoneAnswer(code!, sealed, keyCheckOf(account))
      code!.key.fill(0)
      if (!key) return end("Your phone's answer doesn't open your history. Try again.")
      // Signing out or leaving meanwhile must not hand the key to whoever uses the tab next.
      if (!mounted) return key.fill(0)
      const failed = await onUnlocked(key)
      if (failed) end(failed)
    }
    // Back from Colota the answer is there, so don't wait for the next turn.
    const onShown = () => wait?.poll()

    newPhoneCode().then(
      (made) => {
        if (!mounted) return made.key.fill(0)
        code = made
        wait = waitForAnswer(
          () => readUnlockAnswer(made.id),
          () => document.hidden,
          take
        )
        addEventListener("visibilitychange", onShown)
        setState({ kind: "waiting", text: made.text })
        if (way === "open") location.href = made.text
      },
      () => end("That didn't work. Try again.")
    )
    return () => {
      mounted = false
      wait?.stop()
      removeEventListener("visibilitychange", onShown)
      code?.key.fill(0)
    }
  }, [asked, way, active, account, onUnlocked])

  return { way, state, ask: (way: CodeWay) => setAsked({ way }) }
}
