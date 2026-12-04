/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { useCallback, useEffect, useState } from "react"
import { type Me, readMe, readSetupStatus } from "./api.ts"
import { Button } from "./components/Button.tsx"
import { Card } from "./components/Card.tsx"
import { Header } from "./components/Header.tsx"
import { HomePage } from "./pages/HomePage.tsx"
import { LoginPage } from "./pages/LoginPage.tsx"
import { SetupPage } from "./pages/SetupPage.tsx"

type State =
  | { kind: "loading" }
  | { kind: "setup"; needsToken: boolean; version?: string }
  | { kind: "signedOut" }
  | { kind: "signedIn"; me: Me }
  | { kind: "unreachable" }

async function readState(): Promise<State> {
  const me = await readMe()
  if (me) return { kind: "signedIn", me }
  const setup = await readSetupStatus()
  return setup.needed ? { kind: "setup", needsToken: setup.needsToken, version: setup.version } : { kind: "signedOut" }
}

export function App() {
  const [state, setState] = useState<State>({ kind: "loading" })

  const refresh = useCallback(() => {
    readState().then(setState, () => setState({ kind: "unreachable" }))
  }, [])

  useEffect(refresh, [refresh])

  return (
    <div className={state.kind === "setup" ? "page" : "page narrow"}>
      <Header title={state.kind === "setup" ? "Set up Colota Server" : undefined} />
      <main className="content">
        {state.kind === "setup" && <SetupPage needsToken={state.needsToken} version={state.version} onDone={refresh} />}
        {state.kind === "signedOut" && <LoginPage onSignedIn={refresh} />}
        {state.kind === "signedIn" && <HomePage me={state.me} onSignedOut={() => setState({ kind: "signedOut" })} />}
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
