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
import { AddPhone } from "../components/features/devices/AddPhone.tsx"
import { BackLink } from "../components/ui/BackLink.tsx"
import { Card } from "../components/ui/Card.tsx"
import { LoopbackNote } from "../components/features/devices/LoopbackNote.tsx"
import { PageHeading } from "../components/ui/PageHeading.tsx"
import { onlyThisComputer } from "../utils/pairingLink.ts"
import "./AddPhonePage.css"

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
          <PageHeading title="Add a phone" subtitle="Pair Colota on your phone with a code." />
          {accountMenu}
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
