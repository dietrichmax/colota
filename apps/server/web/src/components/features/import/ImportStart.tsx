/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { useState } from "react"
import type { Account } from "../../../api/account.ts"
import { datesOf } from "../../../history/range.ts"
import { NOT_SET_UP } from "../../../history/unlock.ts"
import type { Survey } from "../../../import/run.ts"
import { viewerDate } from "../../../utils/dates.ts"
import { Button } from "../../ui/Button.tsx"
import { Card } from "../../ui/Card.tsx"
import { ErrorMessage } from "../../ui/ErrorMessage.tsx"
import { pointsText } from "../history/pointText.ts"

type Props = {
  survey: Survey
  points: number
  /** Null without account keys, undefined while it loads. */
  account: Account | null | undefined
  /** Null while no password can open the history. */
  recoveryKey: Uint8Array | null
  onAddPhone: () => void
  onAnother: () => void
  /** Resolves with the message to show, or null when it worked. */
  onStart: (recoveryKey: Uint8Array, account: string) => Promise<string | null>
}

const dateOf = (at: number) => viewerDate(new Date(at * 1000))

/** The dates the points are from and what the test run left out. */
function foundText({ first, last, skipped, repeated }: Survey): string {
  return [
    first !== null && last !== null && `${datesOf({ from: dateOf(first), to: dateOf(last) })}.`,
    repeated > 0 &&
      (repeated === 1
        ? "1 repeated second was skipped."
        : `${repeated.toLocaleString()} repeated seconds were skipped.`),
    skipped > 0 && `${pointsText(skipped)} without a usable time or position ${skipped === 1 ? "was" : "were"} skipped.`
  ]
    .filter(Boolean)
    .join(" ")
}

/** What the test run found, then the button that starts the import, or what has to happen first. */
export function ImportStart({ survey, points, account, recoveryKey, onAddPhone, onAnother, onStart }: Props) {
  const found = foundText(survey)
  const [starting, setStarting] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)

  async function start() {
    setStarting(true)
    setProblem(null)
    setProblem(await onStart(recoveryKey!, account!.account))
    setStarting(false)
  }

  return (
    <Card>
      <div>
        <h2 className="settings-lead">
          {points === 0
            ? "No points to import"
            : `${pointsText(points)} on ${survey.days === 1 ? "1 day" : `${survey.days.toLocaleString()} days`}`}
        </h2>
        {found && <p className="card-text">{found}</p>}
      </div>
      {points === 0 ? (
        <div className="actions">
          <Button onClick={onAnother}>Choose another file</Button>
        </div>
      ) : account === null ? (
        <>
          <p className="card-text">
            Pair your phone first. Colota on it creates the key your history is encrypted with.
          </p>
          <div className="actions">
            <Button onClick={onAddPhone}>Add a phone</Button>
          </div>
        </>
      ) : !recoveryKey ? (
        <p className="card-text">{NOT_SET_UP}</p>
      ) : (
        <>
          <p className="card-text">
            Only points are imported. Visits, places and the rest of the export stay behind. Your browser leaves out
            points at a second your history already has and encrypts the rest. Dates use this browser's time zone.
          </p>
          {problem && <ErrorMessage>{problem}</ErrorMessage>}
          <div className="actions">
            <Button disabled={!account || starting} onClick={start}>
              {starting ? "Starting…" : "Start import"}
            </Button>
          </div>
        </>
      )}
    </Card>
  )
}
