/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { type FormEvent, lazy, Suspense, useLayoutEffect, useRef, useState } from "react"
import { SignedOut } from "../../../api.ts"
import { ListTooLong, UnreadableList } from "../../../utils/sealedList.ts"
import { newPlaceId } from "../../../places/placeList.ts"
import {
  DEFAULT_RADIUS,
  isName,
  MAX_NAME,
  type NamedPlace,
  RADII
} from "../../../../../../../packages/shared/src/places.ts"
import { Button } from "../../ui/Button.tsx"
import { ChipGroup } from "../../ui/ChipGroup.tsx"
import { Dialog } from "../../ui/Dialog.tsx"
import { ErrorBoundary } from "../../ui/ErrorBoundary.tsx"
import { ErrorMessage } from "../../ui/ErrorMessage.tsx"
import { Note } from "../../ui/Note.tsx"
import { TextField } from "../../ui/TextField.tsx"
import { elsewhereText } from "./placeText.ts"
import "../map/PlaceMapFrame.css"

const PlaceMap = lazy(() => import("../map/PlaceMap.tsx").then(({ PlaceMap }) => ({ default: PlaceMap })))

function failureText(error: unknown) {
  if (error instanceof UnreadableList) return "Your places couldn't be opened, so nothing was saved."
  if (error instanceof ListTooLong) return "There are too many places to save another one."
  return "Saving didn't work. Try again."
}

type Props = {
  /** Where a new place goes: the stay it is named from, with the name a place already gives it. */
  at: { latitude: number; longitude: number; name?: string | null }
  /** The named place to rename; null names a new place `at`. */
  place: NamedPlace | null
  /** Stores the place; throws when that fails. */
  onSave: (place: NamedPlace) => Promise<void>
  onClose: () => void
  onSignedOut: () => void
}

/**
 * Names the place a stay is at, or renames a place, with the distance within which a stay counts as there. Open while
 * mounted: it shows before the map inside it starts, so the map fits the circle on a dialog that has a size.
 */
export function NamePlaceDialog({ at, place, onSave, onClose, onSignedOut }: Props) {
  const ref = useRef<HTMLDialogElement>(null)
  const [name, setName] = useState(place?.name ?? "")
  const [radius, setRadius] = useState(place?.radius ?? DEFAULT_RADIUS)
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
      await onSave({
        id: place?.id ?? newPlaceId(),
        name: trimmed,
        latitude,
        longitude,
        radius,
        added: place?.added ?? Math.floor(Date.now() / 1000)
      })
      ref.current?.close()
    } catch (failure) {
      if (failure instanceof SignedOut) return onSignedOut()
      setError(failureText(failure))
      setSaving(false)
    }
  }

  return (
    <Dialog
      ref={ref}
      title={place ? "Rename place" : "Name this place"}
      subtitle={
        !place && at.name
          ? elsewhereText(at.name)
          : "Every stay within the distance below gets this name, on every day."
      }
      onClose={onClose}
    >
      <form className="dialog-form" onSubmit={save}>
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
          <ChipGroup
            className="on-card"
            labelledBy="name-place-radius"
            options={radii.map((value) => ({ value, label: `${value} m` }))}
            value={radius}
            onPick={setRadius}
          />
        </div>
        <ErrorBoundary fallback={null}>
          <Suspense fallback={<div className="place-map-canvas" />}>
            <PlaceMap
              places={[{ latitude, longitude, radius }]}
              label={`Map of the place with a circle of ${radius} m`}
            />
          </Suspense>
        </ErrorBoundary>
        <Note>Your browser encrypts the name before it leaves. The server can't read it.</Note>
        {error && <ErrorMessage>{error}</ErrorMessage>}
        <div className="actions">
          <Button variant="plain" onClick={() => ref.current?.close()}>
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
