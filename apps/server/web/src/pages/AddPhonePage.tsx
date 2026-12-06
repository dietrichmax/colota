/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { ReactNode } from "react"
import {
  FDROID_URL,
  GITHUB_RELEASES_URL,
  IZZYONDROID_URL,
  PLAY_STORE_WEB_URL
} from "../../../../../packages/shared/src/links.ts"
import { cancelPairing } from "../api.ts"
import { AddPhone } from "../components/AddPhone.tsx"
import { BackLink } from "../components/BackLink.tsx"
import { Card } from "../components/Card.tsx"
import { CheckIcon } from "../components/icons.tsx"
import { LoopbackNote } from "../components/LoopbackNote.tsx"
import { PageHeading } from "../components/PageHeading.tsx"
import { onlyThisComputer } from "../pairingLink.ts"
import "./AddPhonePage.css"

const LATER = ["OwnTracks", "Overland"]

type Props = { email: string; accountMenu: ReactNode; onBack: () => void }

export function AddPhonePage({ email, accountMenu, onBack }: Props) {
  const local = onlyThisComputer(location.hostname)

  // Ends a code still on screen, so nobody who saw it can pair once the page is left.
  function back() {
    cancelPairing()
    onBack()
  }

  return (
    <>
      <div className="add-phone-head">
        <BackLink label="Devices & access" onClick={back} />
        <div className="add-phone-title">
          <PageHeading title="Add a phone" subtitle="Pick the app on the phone, then pair it with a code." />
          {accountMenu}
        </div>
      </div>
      <div className="app-choice">
        <span className="field-label" id="app-choice-label">
          App on the phone
        </span>
        <div className="app-choice-chips" role="group" aria-labelledby="app-choice-label">
          <button type="button" aria-pressed="true">
            <CheckIcon />
            Colota · Android
          </button>
          {LATER.map((app) => (
            <button key={app} type="button" disabled>
              {app} <span className="app-choice-later">Coming later</span>
            </button>
          ))}
        </div>
      </div>
      {local ? (
        <LoopbackNote />
      ) : (
        <div className="add-phone">
          <AddPhone email={email} onClose={onBack} />
          <Card tight>
            <h2>In Colota</h2>
            <ol className="add-phone-steps">
              <li>
                Install Colota from <a href={PLAY_STORE_WEB_URL}>Google Play</a>, <a href={FDROID_URL}>F-Droid</a>,{" "}
                <a href={IZZYONDROID_URL}>IzzyOnDroid</a> or <a href={GITHUB_RELEASES_URL}>GitHub</a>.
              </li>
              <li>Scan the code with the phone's camera. Colota opens and asks to pair with this server.</li>
              <li>Create the account, or move it from another phone with its 24 recovery words.</li>
              <li>Set up Password unlock when Colota asks, so your password opens the history here.</li>
            </ol>
          </Card>
        </div>
      )}
    </>
  )
}
