/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { useCallback, useEffect, useState } from "react"
import { type Me, readMe, readSetupStatus } from "./api.ts"
import { Button } from "./components/Button.tsx"
import { Card } from "./components/Card.tsx"
import { Header } from "./components/Header.tsx"
import { takeInviteToken } from "./inviteLink.ts"
import { AcceptInvitePage } from "./pages/AcceptInvitePage.tsx"
import { DayPage } from "./pages/DayPage.tsx"
import { HomePage } from "./pages/HomePage.tsx"
import { LoginPage } from "./pages/LoginPage.tsx"
import { SetupPage } from "./pages/SetupPage.tsx"
import { UnlockPage } from "./pages/UnlockPage.tsx"
import { UsersPage } from "./pages/UsersPage.tsx"
import { useIdleLock } from "./useIdleLock.ts"

type Page = "home" | "users" | "history"

type State =
  | { kind: "loading" }
  | { kind: "setup"; needsToken: boolean; version?: string }
  | { kind: "signedOut" }
  | { kind: "signedIn"; me: Me; page: Page }
  | { kind: "unreachable" }

async function readState(): Promise<State> {
  const me = await readMe()
  if (me) return { kind: "signedIn", me, page: "home" }
  const setup = await readSetupStatus()
  return setup.needed ? { kind: "setup", needsToken: setup.needsToken, version: setup.version } : { kind: "signedOut" }
}

export function App() {
  const [state, setState] = useState<State>({ kind: "loading" })
  const [invite, setInvite] = useState<string | null>(null)
  const [recoveryKey, setRecoveryKey] = useState<Uint8Array | null>(null)
  const lock = useCallback(
    () =>
      setRecoveryKey((key) => {
        key?.fill(0)
        return null
      }),
    []
  )
  useIdleLock(recoveryKey !== null, lock)

  const refresh = useCallback(() => {
    readState().then(setState, () => setState({ kind: "unreachable" }))
  }, [])

  useEffect(refresh, [refresh])

  useEffect(() => {
    const take = () => {
      const token = takeInviteToken(location, history)
      if (token) setInvite(token)
    }
    take()
    addEventListener("hashchange", take)
    return () => removeEventListener("hashchange", take)
  }, [])

  const showInvite = invite !== null && (state.kind === "signedIn" || state.kind === "signedOut")
  const open = (page: Page) => setState((s) => (s.kind === "signedIn" ? { ...s, page } : s))

  const reading = !showInvite && state.kind === "signedIn" && state.page === "history" && recoveryKey
  const pageWidth = reading ? "wide" : state.kind === "setup" || showInvite ? "" : "narrow"

  return (
    <div className={`page ${pageWidth}`}>
      <Header title={state.kind === "setup" ? "Set up Colota Server" : undefined} />
      <main className="content">
        {state.kind === "setup" && <SetupPage needsToken={state.needsToken} version={state.version} onDone={refresh} />}
        {showInvite && invite && (
          <AcceptInvitePage
            token={invite}
            signedInAs={state.kind === "signedIn" ? state.me.email : undefined}
            onDone={() => {
              // Accepting signs this browser in to the new account, so the old one's history must close.
              lock()
              setInvite(null)
              refresh()
            }}
            onCancel={() => setInvite(null)}
          />
        )}
        {!showInvite && state.kind === "signedOut" && <LoginPage onSignedIn={refresh} />}
        {!showInvite && state.kind === "signedIn" && state.page === "home" && (
          <HomePage
            me={state.me}
            onSignedOut={() => {
              lock()
              setState({ kind: "signedOut" })
            }}
            onUsers={() => open("users")}
            onHistory={() => open("history")}
          />
        )}
        {!showInvite && state.kind === "signedIn" && state.page === "users" && (
          <UsersPage onBack={() => open("home")} />
        )}
        {!showInvite && state.kind === "signedIn" && state.page === "history" && !recoveryKey && (
          <UnlockPage email={state.me.email} onUnlocked={setRecoveryKey} onBack={() => open("home")} />
        )}
        {!showInvite && state.kind === "signedIn" && state.page === "history" && recoveryKey && (
          <DayPage recoveryKey={recoveryKey} onLock={lock} onBack={() => open("home")} />
        )}
        {state.kind === "unreachable" && (
          <Card role="alert">
            <p>Colota Server can't be reached.</p>
            <Button onClick={refresh}>Try again</Button>
          </Card>
        )}
      </main>
    </div>
  )
}
