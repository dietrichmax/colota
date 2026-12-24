/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { useCallback, useState } from "react"
import { useFocusEffect } from "@react-navigation/native"
import NativeLocationService from "../services/NativeLocationService"
import type { SavedTrackingProfile } from "../types/global"
import { logger } from "../utils/logger"

/** The profile behind `activeProfileId`, read on every focus because it is edited on another screen. */
export function useActiveProfile(activeProfileId: number | null): SavedTrackingProfile | null {
  const [profile, setProfile] = useState<SavedTrackingProfile | null>(null)

  useFocusEffect(
    useCallback(() => {
      if (activeProfileId === null) {
        setProfile(null)
        return
      }
      let cancelled = false
      NativeLocationService.getProfiles()
        .then((profiles) => {
          if (!cancelled) setProfile(profiles.find((p) => p.id === activeProfileId) ?? null)
        })
        .catch((err) => logger.error("[useActiveProfile] Failed to resolve the active profile:", err))
      return () => {
        cancelled = true
      }
    }, [activeProfileId])
  )

  // The id can change while the screen is out of focus; the old profile must not show until the next read.
  return profile?.id === activeProfileId ? profile : null
}
