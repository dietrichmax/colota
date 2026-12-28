/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { useCallback } from "react"
import { listDevices } from "../api/devices.ts"
import { isSilent, mayLackPoints } from "../components/features/devices/statusText.ts"
import { openStatuses, readable } from "../history/deviceStatus.ts"
import type { DateRange } from "../history/range.ts"
import { useLoad } from "./useLoad.ts"

/**
 * The recording phone while it is silent and the range can lack its points. Read again with each range and judged as it
 * is read, so a page left open for a day doesn't call a phone silent that has reported since.
 */
export function useSilentPhone(recoveryKey: Uint8Array, range: DateRange) {
  const read = useCallback(async () => {
    const phone = (await listDevices()).find(({ recording }) => recording)
    if (!phone) return null
    const statuses = await openStatuses(recoveryKey, [phone])
    return isSilent(phone, readable(statuses.get(phone.id))) ? phone : null
  }, [recoveryKey, range])
  const { data: phone } = useLoad(read)
  return phone && mayLackPoints(phone, range) ? phone : null
}
