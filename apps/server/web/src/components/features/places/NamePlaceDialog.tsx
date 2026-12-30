/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { type FormEvent, useLayoutEffect, useRef, useState } from "react"
import { newPlaceId } from "../../../places/placeList.ts"
import {
  DEFAULT_RADIUS,
  isName,
  MAX_NAME,
  type NamedPlace,
  RADII
} from "../../../../../../../packages/shared/src/places.ts"
import { Button } from "../../ui/Button.tsx"
import { Choices } from "../../ui/Choices.tsx"
import { Dialog } from "../../ui/Dialog.tsx"
import { ErrorMessage } from "../../ui/ErrorMessage.tsx"
import { Note } from "../../ui/Note.tsx"
import { Switch } from "../../ui/Switch.tsx"
import { TextField } from "../../ui/TextField.tsx"
import { LazyPlaceMap } from "../map/LazyPlaceMap.tsx"
import { elsewhereText, saveProblem } from "./placeText.ts"

type Props = {
  /** Where a new place goes: the stay it is named from, with the name a place already gives it. */
  at: { latitude: number; longitude: number; name?: string | null }
  /** The named place to edit; null names a new place `at`. */
  place: NamedPlace | null
  /** Whether photos from Immich show at the place; left out without Immich. */
  photos?: boolean
  /** Stores the place and, when the switch was used, whether it shows photos; throws when that fails. */
  onSave: (place: NamedPlace, photos?: boolean) => Promise<void>
  onClose: () => void
}

/**
 * Names the place a stay is at, or edits a place, with the distance within which a stay counts as there. Open while
 * mounted: it shows before the map inside it starts, so the map fits the circle on a dialog that has a size.
 */
export function NamePlaceDialog({ at, place, photos, onSave, onClose }: Props) {
  const ref = useRef<HTMLDialogElement>(null)
  const [name, setName] = useState(place?.name ?? "")
  const [radius, setRadius] = useState(place?.radius ?? DEFAULT_RADIUS)
  const [showPhotos, setShowPhotos] = useState<boolean>()
  // One ID for every try: a save whose answer got lost may have stored the place
  const [id] = useState(() => place?.id ?? newPlaceId())
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const { latitude, longitude } = place ?? at
  const radii = place && !RADII.includes(place.radius) ? [...RADII, place.radius].sort((a, b) => a - b) : RADII

  useLayoutEffect(() => ref.current?.showModal(), [])

  async function save(event: FormEvent) {
    event.preventDefault()
    const trimmed = name.trim()
    if (!isName(trimmed)) return setError(`Enter a name of up to ${MAX_NAME} characters.`)
    setSaving(true)
    setError(null)
    try {
      const added = place?.added ?? Math.floor(Date.now() / 1000)
      await onSave({ id, name: trimmed, latitude, longitude, radius, added }, showPhotos)
      ref.current?.close()
    } catch (failure) {
      setError(saveProblem(failure))
      setSaving(false)
    }
  }

  return (
    <Dialog
      ref={ref}
      title={place ? "Edit place" : "Name this place"}
      subtitle={
        !place && at.name
          ? elsewhereText(at.name)
          : "Every stay within the distance below gets this name, on every day."
      }
      busy={saving}
      onClose={onClose}
    >
      <form className="form-stack" onSubmit={save}>
        <TextField
          label="Name"
          value={name}
          maxLength={MAX_NAME}
          autoComplete="off"
          required
          onChange={(event) => setName(event.target.value)}
        />
        <div className="field">
          <span id="name-place-radius" className="field-label">
            Counts as this place within
          </span>
          <Choices
            labelledBy="name-place-radius"
            options={radii.map((value) => ({ value, label: `${value} m` }))}
            value={radius}
            onPick={setRadius}
          />
        </div>
        <LazyPlaceMap
          inDialog
          places={[{ latitude, longitude, radius }]}
          label={`Map of the place with a circle of ${radius} m`}
        />
        {photos !== undefined && (
          <Switch
            label="Show photos from Immich here"
            checked={showPhotos ?? photos}
            onChange={(event) => setShowPhotos(event.target.checked)}
          />
        )}
        <Note>Your browser encrypts the name before it leaves. The server can't read it.</Note>
        {error && <ErrorMessage>{error}</ErrorMessage>}
        <div className="actions">
          <Button variant="plain" onClick={() => ref.current?.close()} disabled={saving}>
            Cancel
          </Button>
          <Button type="submit" disabled={saving}>
            {saving ? "Saving…" : "Save"}
          </Button>
        </div>
      </form>
    </Dialog>
  )
}
