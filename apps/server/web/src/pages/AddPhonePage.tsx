/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { AddPhone } from "../components/features/devices/AddPhone.tsx"
import { InstallLinks } from "../components/features/devices/InstallLinks.tsx"
import { LoopbackNote } from "../components/features/devices/LoopbackNote.tsx"
import type { SectionHead } from "../components/features/settings/SettingsHead.tsx"
import { onlyThisComputer } from "../utils/pairingLink.ts"
import "./AddPhonePage.css"

type Props = { email: string; head: SectionHead; onBack: () => void }

export function AddPhonePage({ email, head, onBack }: Props) {
  return (
    <>
      {head({ title: "Add a phone", back: { label: "Phones", onClick: onBack } })}
      {onlyThisComputer(location.hostname) ? (
        <LoopbackNote />
      ) : (
        <div className="add-phone">
          <AddPhone email={email} onClose={onBack} />
          <ol className="add-phone-steps">
            <li>
              <span>
                Install Colota from <InstallLinks />.
              </span>
            </li>
            <li>
              Scan the code with the phone's camera, or tap Open in Colota on the phone itself. Colota asks to pair with
              this server.
            </li>
            <li>
              Create the account, or move it from another phone with your password. Without Password unlock, Colota also
              asks for its 24 recovery words.
            </li>
            <li>Set up Password unlock when Colota asks, so your password opens the history here.</li>
          </ol>
        </div>
      )}
    </>
  )
}
