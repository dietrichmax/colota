/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { useCallback, useEffect, useRef, useState } from "react"
import { logOut, type Me, readMe, readSetupStatus } from "./api.ts"
import { Button } from "./components/ui/Button.tsx"
import { Card } from "./components/ui/Card.tsx"
import { today } from "./dates.ts"
import { ErrorMessage } from "./components/ui/ErrorMessage.tsx"
import { Header } from "./components/ui/Header.tsx"
import { LockedHistory } from "./components/features/history/LockedHistory.tsx"
import { AccountMenu } from "./components/features/account/AccountMenu.tsx"
import { NavRail, type Page } from "./components/ui/NavRail.tsx"
import { AcceptInvitePage } from "./pages/AcceptInvitePage.tsx"
import { AddPhonePage } from "./pages/AddPhonePage.tsx"
import { DayPage, type DayPlace } from "./pages/DayPage.tsx"
import { ImportPage } from "./pages/ImportPage.tsx"
import { forget } from "./history/keepUnlocked.ts"
import { LoginPage } from "./pages/LoginPage.tsx"
import { ResetPasswordPage } from "./pages/ResetPasswordPage.tsx"
import { SettingsPage, type SettingsTab } from "./pages/SettingsPage.tsx"
import { SetupPage } from "./pages/SetupPage.tsx"
import { UnlockPage } from "./pages/UnlockPage.tsx"
import { takeToken, type TokenLink } from "./tokenLink.ts"
import { useIdleLock } from "./useIdleLock.ts"
import { useSessionCheck } from "./useSessionCheck.ts"

type State =
  | { kind: "loading" }
  | { kind: "setup"; needsToken: boolean; version?: string }
  | { kind: "signedOut" }
  | { kind: "signedIn"; me: Me; page: Page; tab: SettingsTab | null }
  | { kind: "unreachable" }

async function readState(page: Page): Promise<State> {
  const me = await readMe()
  if (me) return { kind: "signedIn", me, page, tab: null }
  const setup = await readSetupStatus()
  return setup.needed ? { kind: "setup", needsToken: setup.needsToken, version: setup.version } : { kind: "signedOut" }
}

export function App() {
  const [state, setState] = useState<State>({ kind: "loading" })
  const [link, setLink] = useState<TokenLink | null>(null)
  const [recoveryKey, setRecoveryKey] = useState<Uint8Array | null>(null)
  const [kept, setKept] = useState(false)
  // Outside the unlocked state, so unlocking again returns to the same day and entry.
  const [place, setPlace] = useState<DayPlace | null>(null)
  const [signOutFailed, setSignOutFailed] = useState(false)
  const signingOut = useRef(false)
  // The settings section that sent the user to unlock, to return to once unlocked.
  const unlockFor = useRef<SettingsTab | null>(null)
  const lock = useCallback(() => {
    setKept(false)
    setRecoveryKey((key) => {
      key?.fill(0)
      return null
    })
  }, [])
  const unlocked = useCallback((key: Uint8Array, kept: boolean) => {
    setRecoveryKey((old) => {
      if (old !== key) old?.fill(0)
      return key
    })
    setKept(kept)
    setPlace((place) => place ?? { from: today(), to: today(), selected: null, day: null })
    const tab = unlockFor.current
    unlockFor.current = null
    if (tab) setState((s) => (s.kind === "signedIn" ? { ...s, page: "settings", tab } : s))
  }, [])
  const signedOut = useCallback(() => {
    lock()
    setState({ kind: "signedOut" })
  }, [lock])
  useIdleLock(recoveryKey !== null && !kept, lock)
  useSessionCheck(recoveryKey !== null, kept, lock, signedOut)

  const refresh = useCallback((page: Page = "history") => {
    readState(page).then(setState, () => setState({ kind: "unreachable" }))
  }, [])

  useEffect(refresh, [refresh])

  useEffect(() => {
    const take = () => {
      const taken = takeToken(location, history)
      if (taken) setLink(taken)
    }
    take()
    addEventListener("hashchange", take)
    return () => removeEventListener("hashchange", take)
  }, [])

  const showLink = link !== null && (state.kind === "signedIn" || state.kind === "signedOut")
  const open = (page: Page, tab: SettingsTab | null = null) => {
    unlockFor.current = null
    setSignOutFailed(false)
    setState((s) => (s.kind === "signedIn" ? { ...s, page, tab } : s))
  }
  const addPhone = () => open("addPhone")

  // Waits for the server, or the unlock page would open the kept key again at once. Also without `kept`: the server
  // may keep a key this tab never reopened, which Settings shows.
  async function stopKeeping() {
    if (state.kind === "signedIn") await forget(state.me.email)
  }

  function signOut() {
    if (signingOut.current) return
    signingOut.current = true
    setSignOutFailed(false)
    // Logout deletes the session and the kept key with it.
    logOut()
      .then(
        () => {
          lock()
          setPlace(null)
          setState({ kind: "signedOut" })
        },
        () => setSignOutFailed(true)
      )
      .finally(() => (signingOut.current = false))
  }

  // Both links sign this browser in to the link's account, so the old one's history must close.
  function linkDone() {
    stopKeeping().then(lock)
    setPlace(null)
    setLink(null)
    refresh()
  }

  if (!showLink && state.kind === "signedIn") {
    const { me, page, tab } = state
    const account = (
      <AccountMenu
        me={me}
        onLock={recoveryKey ? () => stopKeeping().then(lock) : undefined}
        onLostPhone={() => open("settings", "devices")}
        onSignOut={signOut}
      />
    )
    return (
      <div className="shell">
        <NavRail page={page} onOpen={open} />
        <div className="page wide">
          <main className="content">
            {page === "history" && !recoveryKey && !place && <div className="account-row">{account}</div>}
            {signOutFailed && <ErrorMessage>Signing out didn't work. Try again.</ErrorMessage>}
            {page === "settings" && (
              <SettingsPage
                me={me}
                tab={tab}
                accountMenu={account}
                recoveryKey={recoveryKey}
                onTab={(tab) => open("settings", tab)}
                onAddPhone={addPhone}
                onImport={() => open("import")}
                onLockHere={() => stopKeeping().then(lock)}
                onUnlock={() => {
                  open("history")
                  unlockFor.current = "backups"
                }}
              />
            )}
            {page === "addPhone" && (
              <AddPhonePage email={me.email} accountMenu={account} onBack={() => open("settings", "devices")} />
            )}
            {page === "import" && (
              <ImportPage
                email={me.email}
                accountMenu={account}
                onAddPhone={addPhone}
                onOpenHistory={() => open("history")}
                onSignedOut={signedOut}
              />
            )}
            {page === "history" && !recoveryKey && place && (
              <LockedHistory accountMenu={account}>
                <UnlockPage email={me.email} returning onUnlocked={unlocked} onAddPhone={addPhone} />
              </LockedHistory>
            )}
            {page === "history" && !recoveryKey && !place && (
              <div className="locked">
                <UnlockPage email={me.email} returning={false} onUnlocked={unlocked} onAddPhone={addPhone} />
              </div>
            )}
            {page === "history" && recoveryKey && place && (
              <DayPage
                recoveryKey={recoveryKey}
                version={me.version}
                place={place}
                accountMenu={account}
                onPlace={setPlace}
                onAddPhone={addPhone}
                onOpenTrash={() => open("settings", "trash")}
                onSignedOut={signedOut}
              />
            )}
          </main>
        </div>
      </div>
    )
  }

  return (
    <div className={`page ${state.kind === "setup" || showLink ? "" : "narrow"}`}>
      <Header title={state.kind === "setup" ? "Set up Colota Server" : undefined} />
      <main className="content">
        {state.kind === "setup" && (
          <SetupPage
            needsToken={state.needsToken}
            version={state.version}
            onDone={(importNext) => refresh(importNext ? "import" : "history")}
          />
        )}
        {showLink && link.kind === "invite" && (
          <AcceptInvitePage
            token={link.token}
            signedInAs={state.kind === "signedIn" ? state.me.email : undefined}
            onDone={linkDone}
            onCancel={() => setLink(null)}
          />
        )}
        {showLink && link.kind === "reset" && (
          <ResetPasswordPage
            key={link.token}
            token={link.token}
            signedInAs={state.kind === "signedIn" ? state.me.email : undefined}
            onDone={linkDone}
            onCancel={() => setLink(null)}
          />
        )}
        {!showLink && state.kind === "signedOut" && <LoginPage onSignedIn={refresh} />}
        {state.kind === "unreachable" && (
          <Card role="alert">
            <p>Colota Server can't be reached.</p>
            <Button onClick={() => refresh()}>Try again</Button>
          </Card>
        )}
      </main>
    </div>
  )
}
