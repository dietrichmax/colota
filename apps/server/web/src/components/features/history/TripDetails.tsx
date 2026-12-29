/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { ReactNode } from "react"
import { countOf } from "../../../history/points.ts"
import type { Entry, Stay, tripAt } from "../../../history/timeline.ts"
import { Button } from "../../ui/Button.tsx"
import { Card } from "../../ui/Card.tsx"
import { LinkButton } from "../../ui/LinkButton.tsx"
import { Row, Rows } from "../../ui/Rows.tsx"
import { endOf, startOf, stayTitle } from "./entryText.ts"
import { mergeHint, speed } from "./tripText.ts"

type Props = {
  trip: NonNullable<ReturnType<typeof tripAt>>
  /** The day's entries, which the trip is one of. */
  entries: Entry[]
  maxSpeed: number
  hasChart: boolean
  editsFailed: boolean
  /** Opens the day with the stay that starts then picked. */
  onOpenStay: (start: number) => void
  /** Left out until the trip edits are read. */
  onTrash?: () => void
  /** Shown above the details. */
  children?: ReactNode
}

/** Where a trip starts and ends and what was recorded, with the ways to correct it. */
export function TripDetails({ trip, entries, maxSpeed, hasChart, editsFailed, onOpenStay, onTrash, children }: Props) {
  const { entry, from, to } = trip
  return (
    <div className="trip-rows">
      {children}
      <Rows label="Details">
        <Row label="From">
          <StayAt stay={from} time={startOf(entry)} onOpen={onOpenStay} />
        </Row>
        <Row label="To">
          <StayAt stay={to} time={endOf(entry)} onOpen={onOpenStay} />
        </Row>
        {maxSpeed > 0 && (
          <Row label="Max speed">
            <span className="row-value">{speed(maxSpeed)}</span>
          </Row>
        )}
        <Row label="Points">
          <span className="row-value">{countOf(entry.trip.locations.map(({ point }) => point)).toLocaleString()}</span>
        </Row>
      </Rows>
      <Card tight aria-labelledby="trip-edit-title">
        <h2 id="trip-edit-title">Not right?</h2>
        <p className="side-note">
          {editsFailed
            ? "Your trip edits couldn't be read, so this trip can't be split here."
            : [
                `Pick a point on the route${hasChart ? " or the speed chart" : ""} to split the trip there or to move a wrong point to the trash.`,
                mergeHint(entries, entry)
              ]
                .filter(Boolean)
                .join(" ")}
        </p>
        {onTrash && (
          <Button variant="plain" onClick={onTrash}>
            Move trip to trash
          </Button>
        )}
      </Card>
    </div>
  )
}

/** A stay's name, which opens the day with the stay picked, where it can be named and the trips around it merged. */
function StayAt({ stay, time, onOpen }: { stay: Stay | null; time: string; onOpen: (start: number) => void }) {
  return (
    <span className="row-value">
      {stay && (
        <>
          <LinkButton onClick={() => onOpen(stay.start)}>{stayTitle(stay)}</LinkButton> at{" "}
        </>
      )}
      {time}
    </span>
  )
}
