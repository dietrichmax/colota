/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { Storage } from "../api/history.ts"
import { pointCountingText, unreadablePointsText } from "../components/features/history/pointText.ts"
import type { SectionHead } from "../components/features/settings/SettingsHead.tsx"
import { Bar } from "../components/ui/Bar.tsx"
import { Button } from "../components/ui/Button.tsx"
import { ErrorMessage } from "../components/ui/ErrorMessage.tsx"
import { Row, Rows } from "../components/ui/Rows.tsx"
import { Warning } from "../components/ui/Warning.tsx"
import type { HistoryStays } from "../hooks/useHistoryStays.ts"
import { type Load, useFresh } from "../hooks/useLoad.ts"
import { isNearlyFull } from "../utils/diskSpace.ts"
import { sizeText } from "../utils/sizeText.ts"

type Props = {
  head: SectionHead
  storage: Load<Storage>
  locked: boolean
  /** The whole history's read, whose points this counts. */
  history: HistoryStays
  onRetry: () => void
  onUnlock: () => void
}

export function StorageTab({ head, storage, locked, history, onRetry, onUnlock }: Props) {
  const { data, failed, reload } = storage
  useFresh(storage)

  if (failed || !data) {
    return (
      <>
        {head()}
        {failed && <ErrorMessage onRetry={reload}>Loading the storage didn't work.</ErrorMessage>}
      </>
    )
  }
  const { used, days, limit } = data
  const full = isNearlyFull({ used, total: limit })

  return (
    <>
      {head()}
      <div className="form-stack">
        <h2 className="settings-lead">
          {sizeText(used)} of {sizeText(limit)}
        </h2>
        <Bar share={used / limit} full={full} />
      </div>
      {full && (
        <Warning title="Storage almost full">
          When it's full, your phone keeps new points and tries again once a day until there is room.
        </Warning>
      )}
      <Rows label="Your history">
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
    </>
  )
}
