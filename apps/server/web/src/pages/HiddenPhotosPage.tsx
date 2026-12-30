/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { useState } from "react"
import type { ImmichKey } from "../api/immich.ts"
import { HiddenPhoto } from "../components/features/photos/HiddenPhoto.tsx"
import { focusTitle, type SectionHead } from "../components/features/settings/SettingsHead.tsx"
import { ErrorMessage } from "../components/ui/ErrorMessage.tsx"
import { useSealedList } from "../hooks/useSealedList.ts"
import { PHOTO_CHOICES, withShown } from "../photos/photoChoices.ts"
import "./HiddenPhotosPage.css"

type Props = { head: SectionHead; source: ImmichKey; recoveryKey: Uint8Array; onBack: () => void }

/** The photos the user hid, the last one first. */
export function HiddenPhotosPage({ head, source, recoveryKey, onBack }: Props) {
  const { list, failed, change } = useSealedList(PHOTO_CHOICES, recoveryKey)
  const [showFailed, setShowFailed] = useState(false)
  const hidden = list && [...list.hidden].reverse()

  async function show(id: string) {
    setShowFailed(false)
    try {
      await change((list) => withShown(list, id))
    } catch {
      setShowFailed(true)
      return false
    }
    if (hidden?.length === 1) focusTitle()
    return true
  }

  return (
    <>
      {head({ title: "Hidden photos", back: { label: "Photos", onClick: onBack } })}
      {failed && <ErrorMessage>Loading the hidden photos didn't work.</ErrorMessage>}
      {hidden && (
        <p className="rows-text">
          {hidden.length ? "Colota doesn't show these photos. They are still in your Immich." : "No photos are hidden."}
        </p>
      )}
      {showFailed && <ErrorMessage>Showing the photo again didn't work. Try again.</ErrorMessage>}
      {hidden && hidden.length > 0 && (
        <ul className="hidden-photos">
          {hidden.map((id, index) => (
            <HiddenPhoto key={id} id={id} number={index + 1} source={source} onShow={() => show(id)} />
          ))}
        </ul>
      )}
    </>
  )
}
