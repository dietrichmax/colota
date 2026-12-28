/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { useEffect, useState } from "react"
import { type Device, listDevices } from "../api/devices.ts"

const POLL_MS = 3000

export type Waiting = { known: Set<string>; until: number }

/**
 * Lists the devices every few seconds while a pairing code is open and returns the first one that wasn't known, or
 * "expired" when the code ended without one. A list after the end still counts, since the phone may have paired late.
 */
export function useNewPhone(waiting: Waiting | null): Device | "expired" | null {
  const [result, setResult] = useState<Device | "expired" | null>(null)

  useEffect(() => {
    setResult(null)
    if (!waiting) return
    let stopped = false
    const timer = setInterval(async () => {
      const last = Date.now() >= waiting.until
      const devices = await listDevices().catch(() => null)
      if (stopped) return
      const phone = devices?.find((device) => !waiting.known.has(device.id))
      if (!phone && !(last && devices)) return
      stopped = true
      clearInterval(timer)
      setResult(phone ?? "expired")
    }, POLL_MS)
    return () => {
      stopped = true
      clearInterval(timer)
    }
  }, [waiting])

  return result
}
