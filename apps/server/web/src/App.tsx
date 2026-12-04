/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { useCallback, useEffect, useState } from "react"
import { type Me, readMe } from "./api.ts"
import { Button } from "./components/Button.tsx"
import { Card } from "./components/Card.tsx"
import { Header } from "./components/Header.tsx"
import { HomePage } from "./pages/HomePage.tsx"
import { LoginPage } from "./pages/LoginPage.tsx"

type State = { kind: "loading" } | { kind: "signedOut" } | { kind: "signedIn"; me: Me } | { kind: "unreachable" }

export function App() {
  const [state, setState] = useState<State>({ kind: "loading" })

  const refresh = useCallback(() => {
    readMe().then(
      (me) => setState(me ? { kind: "signedIn", me } : { kind: "signedOut" }),
      () => setState({ kind: "unreachable" })
    )
  }, [])

  useEffect(refresh, [refresh])

  return (
    <div className="page">
      <Header />
      <main className="content">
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
