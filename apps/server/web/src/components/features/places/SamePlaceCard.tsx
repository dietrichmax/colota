/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { useId, useMemo, useState } from "react"
import { SignedOut } from "../../../api.ts"
import { UnreadablePlaces } from "../../../places/changePlaces.ts"
import { merged, mergedRadius } from "../../../places/mergePlaces.ts"
import { type HistoryStay, visitsOf } from "../../../places/visits.ts"
import { type NamedPlace, type PlaceList, withApart } from "../../../../../../../packages/shared/src/places.ts"
import { Button } from "../../ui/Button.tsx"
import { Card } from "../../ui/Card.tsx"
import { ErrorMessage } from "../../ui/ErrorMessage.tsx"
import { MergeIcon } from "../../ui/icons.tsx"
import { MergePlaceDialog } from "./MergePlaceDialog.tsx"
import { sameText } from "./placeText.ts"

type Props = {
  place: NamedPlace
  /** The place whose circle overlaps `place`'s, `distance` metres away. */
  other: NamedPlace
  distance: number
  list: PlaceList
  /** The stays of the whole history and each place's visits in them, null while they are read. */
  stays: readonly HistoryStay[] | null
  visits: Map<string, HistoryStay[]> | null
  change: (edit: (list: PlaceList) => PlaceList) => Promise<void>
  /** Called once the two are merged or kept apart. */
  onDone: () => void
  onSignedOut: () => void
}

const countIn = (visits: Map<string, HistoryStay[]>, id: string) => visits.get(id)?.length ?? 0

/** Asks whether `other` is the same place as `place`, with Merge and Keep apart. */
export function SamePlaceCard({ place, other, distance, list, stays, visits, change, onDone, onSignedOut }: Props) {
  const titleId = useId()
  const [asking, setAsking] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // Counted only while the dialog asks, since it reads the whole history again.
  const counts = useMemo(() => {
    if (!asking || !stays || !visits) return null
    const after = visitsOf(stays, merged(list, place.id, other.id).places)
    const losing = list.places.filter(
      ({ id }) => id !== place.id && id !== other.id && countIn(after, id) < countIn(visits, id)
    )
    return {
      keep: countIn(visits, place.id),
      merged: countIn(after, place.id),
      losing: losing.map((loser) => ({
        place: loser,
        before: countIn(visits, loser.id),
        after: countIn(after, loser.id)
      }))
    }
  }, [asking, stays, visits, list, place, other])

  async function keepApart() {
    setSaving(true)
    setError(null)
    try {
      await change((list) => withApart(list, place.id, other.id))
      onDone()
    } catch (failure) {
      if (failure instanceof SignedOut) return onSignedOut()
      setError(
        failure instanceof UnreadablePlaces
          ? "Your places couldn't be opened, so nothing was saved."
          : "Saving didn't work. Try again."
      )
      setSaving(false)
    }
  }

  return (
    <Card aria-labelledby={titleId}>
      <h2 id={titleId}>Same place?</h2>
      <p className="card-text">{sameText(other, distance, visits && countIn(visits, other.id))}</p>
      {error && <ErrorMessage>{error}</ErrorMessage>}
      <div className="actions">
        <Button disabled={saving} aria-haspopup="dialog" onClick={() => setAsking(true)}>
          <MergeIcon />
          Merge
        </Button>
        <Button variant="secondary" disabled={saving} onClick={keepApart}>
          Keep apart
        </Button>
      </div>
      {asking && (
        <MergePlaceDialog
          keep={place}
          other={other}
          radius={mergedRadius(place, other)}
          counts={counts}
          onMerge={async () => {
            await change((list) => merged(list, place.id, other.id))
            onDone()
          }}
          onClose={() => setAsking(false)}
          onSignedOut={onSignedOut}
        />
      )}
    </Card>
  )
}
