/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { useEffect, useState } from "react"
import NativeLocationService from "../services/NativeLocationService"
import type { Geofence } from "../types/global"
import { logger } from "../utils/logger"

/** Every geofence but the one being edited, for the map it is placed on. Empty while they load or can't be read. */
export function useOtherGeofences(geofenceId?: number): Geofence[] {
  const [others, setOthers] = useState<Geofence[]>([])

  useEffect(() => {
    let active = true
    NativeLocationService.getGeofences()
      .then((zones) => {
        if (active) setOthers(zones.filter((zone) => zone.id !== geofenceId))
      })
      .catch((err) => logger.error("[useOtherGeofences] Failed to load the other geofences:", err))
    return () => {
      active = false
    }
  }, [geofenceId])

  return others
}
