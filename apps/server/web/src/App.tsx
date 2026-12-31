/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { type MouseEvent, useCallback, useEffect, useRef, useState } from "react"
import { logOut } from "./api/account.ts"
import { cancelPairing } from "./api/devices.ts"
import { type Me, onSessionEnd, readMe } from "./api/request.ts"
import { readSetupStatus } from "./api/setup.ts"
import { Button } from "./components/ui/Button.tsx"
import { Card } from "./components/ui/Card.tsx"
import { today } from "./utils/dates.ts"
import { ErrorMessage } from "./components/ui/ErrorMessage.tsx"
import { Header } from "./components/ui/Header.tsx"
import { LockedHistory } from "./components/features/history/LockedHistory.tsx"
import { AccountMenu } from "./components/features/account/AccountMenu.tsx"
import { NavRail } from "./components/ui/NavRail.tsx"
import { AcceptInvitePage } from "./pages/AcceptInvitePage.tsx"
import { DayPage, type DayPlace } from "./pages/DayPage.tsx"
import { PlacePage } from "./pages/PlacePage.tsx"
import { PlacesPage } from "./pages/PlacesPage.tsx"
import { forget, forgetHere, keepUnlocked } from "./history/keepUnlocked.ts"
import { LoginPage } from "./pages/LoginPage.tsx"
import { ResetPasswordPage } from "./pages/ResetPasswordPage.tsx"
import { SettingsPage } from "./pages/SettingsPage.tsx"
import { SetupPage } from "./pages/SetupPage.tsx"
import { TripPage } from "./pages/TripPage.tsx"
import { UnlockPage } from "./pages/UnlockPage.tsx"
import { type Page, placeBackOf, type Route, routeFrom, routeHash, type SettingsTab } from "./utils/route.ts"
import { takeToken, type TokenLink } from "./utils/tokenLink.ts"
import { useHistoryStays } from "./hooks/useHistoryStays.ts"
import { useIdleLock } from "./hooks/useIdleLock.ts"
import { useMediaQuery } from "./hooks/useMediaQuery.ts"
import { useSessionCheck } from "./hooks/useSessionCheck.ts"

type State =
  | { kind: "loading" }
  | { kind: "setup"; needsToken: boolean; version?: string; restoring: boolean }
  | { kind: "signedOut" }
  | { kind: "signedIn"; me: Me }
  | { kind: "unreachable" }

/** The setup status first: it answers during a restore from the setup, while `/api/me` would wait on its locks. */
async function readState(): Promise<State> {
  const setup = await readSetupStatus()
  if (setup.needed) {
    return {
      kind: "setup",
      needsToken: setup.needsToken,
      version: setup.version,
      restoring: setup.restore === "running"
    }
  }
  const me = await readMe()
  return me ? { kind: "signedIn", me } : { kind: "signedOut" }
}

// The fragment names the page, so the skip link moves focus itself instead of following its href.
function skipToMain(event: MouseEvent<HTMLAnchorElement>) {
  event.preventDefault()
  document.getElementById("main")?.focus()
}

export function App() {
  const [state, setState] = useState<State>({ kind: "loading" })
  const [route, setRoute] = useState<Route>(() => routeFrom(location.hash))
  const [link, setLink] = useState<TokenLink | null>(null)
  const [recoveryKey, setRecoveryKey] = useState<Uint8Array | null>(null)
  const [kept, setKept] = useState(false)
  // Outside the unlocked state, so unlocking again returns to the same day and entry.
  const [place, setPlace] = useState<DayPlace | null>(null)
  const [signOutFailed, setSignOutFailed] = useState(false)
  const signingOut = useRef(false)
  const phone = useMediaQuery("(max-width: 700px)")
  // The settings section that sent the user to unlock, to return to once unlocked.
  const unlockFor = useRef<SettingsTab | null>(null)

  // Each page is a history entry of its own, so the back gesture and a reload stay in Colota.
  const show = useCallback((next: Route) => {
    // The unlock a section asked for no longer applies once the user goes elsewhere.
    if (next.page !== "history") unlockFor.current = null
    setSignOutFailed(false)
    setRoute(next)
  }, [])
  const go = useCallback(
    (next: Route) => {
      const hash = routeHash(next)
      if (location.hash !== hash) history.pushState({ back: location.hash }, "", hash)
      show(next)
    },
    [show]
  )
  // A back button returns through the history when it came from there, so the back gesture doesn't reopen this page.
  const back = (to: Route) => {
    const from = history.state?.back
    if (typeof from !== "string" || routeHash(routeFrom(from)) !== routeHash(to)) return go(to)
    history.back()
    show(to)
  }
  const placeBack = placeBackOf(history.state?.back)
  const lock = useCallback(() => {
    setKept(false)
    setRecoveryKey((key) => {
      key?.fill(0)
      return null
    })
  }, [])
  const unlocked = useCallback(
    (key: Uint8Array, kept: boolean) => {
      setRecoveryKey((old) => {
        if (old !== key) old?.fill(0)
        return key
      })
      setKept(kept)
      setPlace((place) => place ?? { from: today(), to: today(), selected: null, day: null })
      const tab = unlockFor.current
      unlockFor.current = null
      if (tab) go({ page: "settings", tab })
    },
    [go]
  )
  const signedOut = useCallback(() => {
    lock()
    unlockFor.current = null
    setState({ kind: "signedOut" })
  }, [lock])
  useEffect(() => onSessionEnd(signedOut), [signedOut])
  useIdleLock(recoveryKey !== null && !kept, lock)
  const historyStays = useHistoryStays(
    recoveryKey,
    route.page === "places" ? "places" : route.page === "settings" && route.tab === "storage" ? "storage" : null
  )
  useSessionCheck(recoveryKey !== null, kept, lock)

  const refresh = useCallback(() => {
    readState().then(
      (next) => (next.kind === "signedOut" ? signedOut() : setState(next)),
      () => setState({ kind: "unreachable" })
    )
  }, [signedOut])

  // The key comes before the account, so the unlock page never shows in between.
  function signedIn(key: Uint8Array | null, kept: boolean) {
    if (key) unlocked(key, kept)
    refresh()
  }

  useEffect(refresh, [refresh])

  useEffect(() => {
    const take = () => {
      const taken = takeToken(location, history)
      if (taken) setLink(taken)
      show(routeFrom(location.hash))
    }
    take()
    addEventListener("hashchange", take)
    return () => removeEventListener("hashchange", take)
  }, [show])

  const showLink = link !== null && (state.kind === "signedIn" || state.kind === "signedOut")
  const open = (page: Page, tab: SettingsTab | null = null) => go({ page, tab })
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
    // A pairing code on screen ends first: without the session it can't be withdrawn any more.
    const withdrawn = route.page === "addPhone" ? cancelPairing() : Promise.resolve()
    const email = state.kind === "signedIn" ? state.me.email : null
    // Logout deletes the session and the kept key with it, and this browser's half is deleted after it.
    withdrawn
      .then(logOut)
      .then(
        () => {
          if (email) forgetHere(email).catch(() => {})
          lock()
          setPlace(null)
          unlockFor.current = null
          go({ page: "history", tab: null })
          setState({ kind: "signedOut" })
        },
        () => setSignOutFailed(true)
      )
      .finally(() => (signingOut.current = false))
  }

  // The change ended the session and with it the kept key, so a tab kept unlocked keeps it again under the new email.
  async function loginChanged(email: string) {
    // Lock zeroes the key: a copy stays whole while this waits, and a Lock meanwhile keeps nothing.
    const key = kept && recoveryKey ? recoveryKey.slice() : null
    try {
      await stopKeeping()
      if (key && recoveryKey?.some(Boolean) && !(await keepUnlocked(email, key))) setKept(false)
    } finally {
      key?.fill(0)
    }
    refresh()
  }

  // Both links sign this browser in to the link's account, so the old one's history must close.
  function linkDone() {
    stopKeeping().then(lock)
    setPlace(null)
    setLink(null)
    go({ page: "history", tab: null })
    refresh()
  }

  if (!showLink && state.kind === "signedIn") {
    const { me } = state
    const { page, tab, date, start } = route
    const section: Partial<Record<Page, SettingsTab>> = {
      addPhone: "phones",
      import: "transfer",
      hiddenPhotos: "photos"
    }
    // The settings section on screen, also while a page opened from it shows.
    const settingsTab = section[page] ?? tab
    const lockedHere = (page === "history" && !place) || page === "places" || page === "trip"
    const manageLayers = me.role === "admin" ? () => open("settings", "map") : undefined
    const account = (
      <AccountMenu
        me={me}
        onLock={recoveryKey ? () => stopKeeping().then(lock) : undefined}
        onLostPhone={() => open("settings", "phones")}
        onSignOut={signOut}
      />
    )
    const pageAccount = phone && account
    return (
      <div className="shell">
        <a className="skip-link" href="#main" onClick={skipToMain}>
          Skip to content
        </a>
        <NavRail page={page} accountMenu={!phone && account} />
        <div className="page wide">
          <main className="content" id="main" tabIndex={-1}>
            {signOutFailed && <ErrorMessage>Signing out didn't work. Try again.</ErrorMessage>}
            {(page === "settings" || section[page]) && (
              <SettingsPage
                me={me}
                tab={settingsTab}
                adding={page === "addPhone"}
                importing={page === "import"}
                hiddenPhotos={page === "hiddenPhotos"}
                accountMenu={pageAccount}
                recoveryKey={recoveryKey}
                history={historyStays}
                onTab={(tab) => open("settings", tab)}
                onBack={(tab) => back({ page: "settings", tab })}
                onAddPhone={addPhone}
                onImport={() => open("import")}
                onHiddenPhotos={() => open("hiddenPhotos")}
                onOpenHistory={() => open("history")}
                onLockHere={() => stopKeeping().then(lock)}
                onRenamed={refresh}
                onLoginChanged={loginChanged}
                onUnlock={() => {
                  open("history")
                  unlockFor.current = settingsTab
                }}
              />
            )}
            {page === "history" && !recoveryKey && place && (
              <LockedHistory accountMenu={pageAccount}>
                <UnlockPage email={me.email} returning onUnlocked={unlocked} onAddPhone={addPhone} />
              </LockedHistory>
            )}
            {!recoveryKey && lockedHere && (
              <UnlockPage
                email={me.email}
                returning={false}
                accountMenu={pageAccount}
                onUnlocked={unlocked}
                onAddPhone={addPhone}
              />
            )}
            {page === "places" && recoveryKey && !route.placeId && (
              <PlacesPage
                recoveryKey={recoveryKey}
                stays={historyStays.stays}
                accountMenu={pageAccount}
                onRetry={historyStays.retry}
                onOpen={(placeId) => go({ page: "places", tab: null, placeId })}
                onOpenHistory={() => open("history")}
                onManageLayers={manageLayers}
              />
            )}
            {page === "places" && recoveryKey && route.placeId && (
              <PlacePage
                key={route.placeId}
                placeId={route.placeId}
                recoveryKey={recoveryKey}
                stays={historyStays.stays}
                accountMenu={pageAccount}
                onRetry={historyStays.retry}
                backLabel={placeBack.page === "history" ? "History" : "Places"}
                onBack={() => back(placeBack)}
                onOpenVisit={(visit) => {
                  setPlace({ from: visit.date, to: visit.date, selected: visit.start, day: null })
                  open("history")
                }}
                photosOpen={route.photos ?? false}
                onPhotos={(open) => {
                  const here: Route = { page: "places", tab: null, placeId: route.placeId }
                  if (open) go({ ...here, photos: true })
                  else back(here)
                }}
                onManageLayers={manageLayers}
              />
            )}
            {page === "history" && recoveryKey && place && (
              <DayPage
                recoveryKey={recoveryKey}
                version={me.version}
                place={place}
                accountMenu={pageAccount}
                onPlace={setPlace}
                onAddPhone={addPhone}
                onImport={() => open("import")}
                onOpenTrash={() => open("settings", "trash")}
                onManageLayers={manageLayers}
                onOpenTrip={(date, start) => go({ page: "trip", tab: null, date, start })}
                onOpenPlace={(placeId) => go({ page: "places", tab: null, placeId })}
              />
            )}
            {page === "trip" && recoveryKey && date && start && (
              <TripPage
                key={date}
                recoveryKey={recoveryKey}
                version={me.version}
                date={date}
                start={start}
                accountMenu={pageAccount}
                onStart={(start) => {
                  const moved = { ...route, start }
                  history.replaceState(history.state, "", routeHash(moved))
                  setRoute(moved)
                }}
                onOpenDay={(selected) => {
                  setPlace({ from: date, to: date, selected, day: null })
                  back({ page: "history", tab: null })
                }}
                onManageLayers={manageLayers}
              />
            )}
          </main>
        </div>
      </div>
    )
  }

  return (
    <div className={state.kind === "setup" ? "page gate" : "page narrow gate"}>
      <Header />
      <main className="content">
        {state.kind === "setup" && (
          <SetupPage
            needsToken={state.needsToken}
            version={state.version}
            restoring={state.restoring}
            onDone={(importNext) => {
              go({ page: importNext ? "import" : "history", tab: null })
              refresh()
            }}
          />
        )}
        {showLink && link.kind === "invite" && (
          <AcceptInvitePage
            key={link.token}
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
        {!showLink && state.kind === "signedOut" && <LoginPage onSignedIn={signedIn} />}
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
