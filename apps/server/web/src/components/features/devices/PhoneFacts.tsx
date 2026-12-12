/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { useCallback } from "react"
import { ago } from "../../../utils/dates.ts"
import { isoTime } from "../../../history/exportText.ts"
import { readLastPoint } from "../../../history/lastPoint.ts"
import { useLoad } from "../../../hooks/useLoad.ts"
import { batteryText } from "./accessText.ts"
import { Button } from "../../ui/Button.tsx"
import { ErrorMessage } from "../../ui/ErrorMessage.tsx"

type Props = { recoveryKey: Uint8Array | null; identity: string; lastDay: number; onUnlock: () => void }

/** What the recording phone's newest point says; only an unlocked browser can open it. */
export function PhoneFacts({ recoveryKey, identity, lastDay, onUnlock }: Props) {
  if (!recoveryKey) {
    return (
      <>
        <p className="card-text">Unlock your history to see the last point and battery.</p>
        <div className="actions">
          <Button variant="plain" onClick={onUnlock}>
            Unlock
          </Button>
        </div>
      </>
    )
  }
  return <LastPoint recoveryKey={recoveryKey} identity={identity} lastDay={lastDay} />
}

function LastPoint({ recoveryKey, identity, lastDay }: { recoveryKey: Uint8Array; identity: string; lastDay: number }) {
  const read = useCallback(() => readLastPoint(recoveryKey, identity, lastDay), [recoveryKey, identity, lastDay])
  const { data, failed, reload } = useLoad(read)

  if (failed) {
    return (
      <p className="card-text">
        Reading the last point didn't work.{" "}
        <Button variant="plain" onClick={reload}>
          Try again
        </Button>
      </p>
    )
  }
  const point = data?.point
  const battery = point ? batteryText(point) : "…"
  return (
    <>
      {point !== null && (
        <dl className="phone-facts">
          <div>
            <dt>Last point</dt>
            <dd>{point ? ago(isoTime(point.at)) : "…"}</dd>
          </div>
          {battery && (
            <div>
              <dt>Battery</dt>
              <dd>{battery}</dd>
            </div>
          )}
        </dl>
      )}
      {data && data.unreadable > 0 && (
        <ErrorMessage>
          {data.unreadable === 1 ? "1 part" : `${data.unreadable} parts`} of its last day couldn't be opened, so its
          last point may be later.
        </ErrorMessage>
      )}
    </>
  )
}
