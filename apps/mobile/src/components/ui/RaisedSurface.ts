/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { createContext, useContext } from "react"
import { useTheme } from "../../hooks/useTheme"

/** True inside a dock or a dialog, which paint `surfaceRaised`. */
export const RaisedSurface = createContext(false)

/** A resting fill one step back from its surface: in dark a raised surface is the `well` tint, so it steps back to the ground. */
export function useStepBackFill(): string {
  const { colors, isDark } = useTheme()
  return useContext(RaisedSurface) && isDark ? colors.background : colors.well
}
