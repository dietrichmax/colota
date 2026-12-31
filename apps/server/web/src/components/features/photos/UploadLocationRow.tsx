/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { useState } from "react"
import { type PhotoChoices, withAddsLocation } from "../../../photos/photoChoices.ts"
import { ErrorMessage } from "../../ui/ErrorMessage.tsx"
import { Switch } from "../../ui/Switch.tsx"

type Props = {
  addsLocation: boolean
  change: (edit: (list: PhotoChoices) => PhotoChoices) => Promise<void>
}

/** Whether Colota adds a location to uploaded photos that have none. */
export function UploadLocationRow({ addsLocation, change }: Props) {
  const [saving, setSaving] = useState<boolean | null>(null)
  const [failed, setFailed] = useState(false)

  // Clicks while saving are ignored rather than disabling the switch, which would drop the keyboard focus.
  async function store(on: boolean) {
    if (saving !== null) return
    setSaving(on)
    setFailed(false)
    await change((list) => withAddsLocation(list, on)).catch(() => setFailed(true))
    setSaving(null)
  }

  return (
    <>
      <Switch
        label="Add a missing location when uploading"
        checked={saving ?? addsLocation}
        onChange={(event) => store(event.target.checked)}
      />
      {failed && <ErrorMessage>Saving didn't work. Try again.</ErrorMessage>}
    </>
  )
}
