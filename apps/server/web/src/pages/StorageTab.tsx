/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { readStorage } from "../api.ts"
import { pointCountingText, unreadablePointsText } from "../components/features/history/pointText.ts"
import { Bar } from "../components/ui/Bar.tsx"
import { Button } from "../components/ui/Button.tsx"
import { ErrorMessage } from "../components/ui/ErrorMessage.tsx"
import { Row, Rows } from "../components/ui/Rows.tsx"
import { sizeText } from "../utils/sizeText.ts"
import type { HistoryStays } from "../hooks/useHistoryStays.ts"
import { useLoad } from "../hooks/useLoad.ts"
import "./StorageTab.css"

/** From here the bar warns that uploads stop soon. */
const NEARLY_FULL = 0.9

type Props = {
  locked: boolean
  /** The whole history's read, whose points the tab counts. */
  history: HistoryStays
  onRetry: () => void
  onUnlock: () => void
}

export function StorageTab({ locked, history, onRetry, onUnlock }: Props) {
  const { data, failed, reload } = useLoad(readStorage)

  if (failed) {
    return (
      <ErrorMessage>
        Loading the storage didn't work.{" "}
        <Button variant="plain" onClick={reload}>
          Try again
        </Button>
      </ErrorMessage>
    )
  }
  if (!data) return null
  const { used, days, limit, household } = data
  const share = limit ? Math.min(used / limit, 1) : null
  const nearlyFull = share !== null && share >= NEARLY_FULL

  return (
    <>
      <Rows
        label="Your history"
        titled
        footer={
          nearlyFull && "When it's full, your phone keeps new points and tries again once a day until there is room."
        }
      >
        <Row label="Used">{limit ? `${sizeText(used)} of ${sizeText(limit)}` : sizeText(used)}</Row>
        {share !== null && (
          <div className="usage-bar">
            <Bar share={share} full={nearlyFull} />
          </div>
        )}
        {!limit && <Row label="Limit">None</Row>}
        <Row label="Days with history">{days.toLocaleString()}</Row>
        {days === 0 ? (
          <Row label="Points">0</Row>
        ) : locked ? (
          <Row label="Points">
            <Button variant="plain" onClick={onUnlock}>
              Unlock to count
            </Button>
          </Row>
        ) : history.kind === "failed" ? (
          <Row label="Points couldn't be counted." warning>
            <Button variant="plain" onClick={onRetry}>
              Try again
            </Button>
          </Row>
        ) : (
          <Row label="Points">
            <span aria-live="polite">
              {history.kind === "read"
                ? history.points.toLocaleString()
                : pointCountingText(history.kind === "reading" ? history.progress : null)}
            </span>
          </Row>
        )}
        {!locked && history.kind === "read" && history.unreadable > 0 && (
          <Row label={unreadablePointsText(history.unreadable)} warning />
        )}
      </Rows>
      {household && (
        <Rows
          label="Household"
          titled
          footer="The database also holds accounts and sessions, and PostgreSQL's own files."
        >
          {household.users.map((user) => (
            <Row key={user.id} label={user.name}>
              {sizeText(user.used)}
            </Row>
          ))}
          <Row label="Database">{sizeText(household.database)}</Row>
        </Rows>
      )}
    </>
  )
}
