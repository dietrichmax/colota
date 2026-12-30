/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import "../../../../packages/shared/src/css/controls.css"
import { StrictMode, useEffect, useState } from "react"
import { createRoot } from "react-dom/client"
import { App } from "./App.tsx"
import { LivePage } from "./pages/LivePage.tsx"
import "./tokens.css"
import "./fonts.css"
import "./styles.css"

const isLive = (hash: string) => hash.startsWith("#live=")
const OPENED_LIVE = isLive(location.hash)

/** A live link opens its page alone, so a viewer without an account never reaches sign-in or setup. */
function Root() {
  const [hash, setHash] = useState(location.hash)
  useEffect(() => {
    // The maps read their layers once, by what the page opened as, so going between a live link and the app loads anew.
    const update = () => (isLive(location.hash) === OPENED_LIVE ? setHash(location.hash) : location.reload())
    addEventListener("hashchange", update)
    return () => removeEventListener("hashchange", update)
  }, [])
  return OPENED_LIVE ? <LivePage key={hash} hash={hash} /> : <App />
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Root />
  </StrictMode>
)
