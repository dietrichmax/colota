/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import React from "react"
import { View } from "react-native"
import Svg, { Path } from "react-native-svg"
import { size } from "../../../constants"

type Props = {
  heading: number
  pitch: number
  color: string
}

const STROKE_WIDTH = (1.5 * 24) / size.icon.md

/** Points to north on the map and lies flatter the more the map is tilted. Both angles are in degrees. */
export function CompassNeedle({ heading, pitch, color }: Props) {
  // Two views, because Android drops the shear of a scale and a rotation in one transform.
  return (
    <View style={{ transform: [{ scaleY: Math.cos((pitch * Math.PI) / 180) }] }}>
      <View style={{ transform: [{ rotate: `${-heading}deg` }] }}>
        <Svg width={size.icon.md} height={size.icon.md} viewBox="0 0 24 24" fill="none">
          <Path d="M12 3 7.5 12h9z" fill={color} stroke={color} strokeWidth={STROKE_WIDTH} strokeLinejoin="round" />
          <Path d="M7.5 12 12 21l4.5-9" stroke={color} strokeWidth={STROKE_WIDTH} strokeLinejoin="round" />
        </Svg>
      </View>
    </View>
  )
}
