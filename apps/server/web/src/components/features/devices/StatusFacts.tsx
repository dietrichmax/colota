/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { DeviceStatus } from "../../../history/deviceStatus.ts"
import { isoTime } from "../../../history/exportText.ts"
import { ago } from "../../../utils/dates.ts"
import { unsentText } from "./statusText.ts"

/** What the phone said about its queue and app, and when it said it. A `silent` phone's count is long out of date. */
export function StatusFacts({ status, silent }: { status: DeviceStatus; silent: boolean }) {
  const unsent = silent ? "Unknown" : unsentText(status)
  return (
    <dl className="phone-facts">
      {unsent && (
        <div>
          <dt>Unsent points</dt>
          <dd>{unsent}</dd>
        </div>
      )}
      {status.app && (
        <div>
          <dt>App</dt>
          <dd>Colota {status.app}</dd>
        </div>
      )}
      {status.sealed !== null && (
        <div>
          <dt>Status sent</dt>
          <dd>{ago(isoTime(status.sealed))}</dd>
        </div>
      )}
    </dl>
  )
}
