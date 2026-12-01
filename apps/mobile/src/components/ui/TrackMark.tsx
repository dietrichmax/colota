/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import React from "react"
import Svg, { Circle, Path } from "react-native-svg"

type TrackMarkProps = {
  size?: number
  color?: string
  strokeWidth?: number
}

/** The app icon's ring and dot on Lucide's 24 grid. */
export function TrackMark({ size = 24, color = "currentColor", strokeWidth = 1.5 }: TrackMarkProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path d="M16.14 18.13A8 8 0 1 1 17.55 7.41" stroke={color} strokeWidth={strokeWidth} strokeLinecap="round" />
      <Circle cx="18.99" cy="11.58" r="2" fill={color} />
    </Svg>
  )
}
