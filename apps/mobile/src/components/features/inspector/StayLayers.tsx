/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import React, { useMemo } from "react"
import type { NativeSyntheticEvent } from "react-native"
import { GeoJSONSource, Layer, type PressEventWithFeatures } from "@maplibre/maplibre-react-native"
import type { ThemeColors } from "../../../types/global"
import type { Stay } from "../../../utils/timeline"
import { ZONE_HITBOX } from "../map/mapUtils"

type Props = {
  stays: Stay[]
  pickedKey: number | null
  /** A trip or a stay is picked, so every ring but the picked one steps back. */
  dimmed: boolean
  colors: ThemeColors
  onPress: (event: NativeSyntheticEvent<PressEventWithFeatures>) => void
  /** The layer these are drawn above. */
  afterId: string
}

/** The stays' top layer, for a layer drawn above them. */
export const STAY_TOP_LAYER = "stay-number"

const PICKED = ["get", "picked"]
const HAS_NAME: ["has", "name"] = ["has", "name"]
const NAME_MAX_CHARS = 24

// Map text wraps but never ends in an ellipsis, so a long name is cut here.
function mapName(name: string): string {
  const chars = Array.from(name)
  return chars.length > NAME_MAX_CHARS ? chars.slice(0, NAME_MAX_CHARS - 1).join("") + "…" : name
}

/** Each stay as a ring with its place number, the picked one on top, and a named stay's name under its ring. */
export function StayLayers({ stays, pickedKey, dimmed, colors, onPress, afterId }: Props) {
  const data = useMemo<GeoJSON.FeatureCollection>(
    () => ({
      type: "FeatureCollection",
      features: stays.map((stay) => ({
        type: "Feature",
        properties: {
          key: stay.key,
          number: stay.number,
          picked: stay.key === pickedKey,
          ...(stay.place && { name: mapName(stay.place.name) })
        },
        geometry: { type: "Point", coordinates: [stay.longitude, stay.latitude] }
      }))
    }),
    [stays, pickedKey]
  )

  const styles = useMemo(() => {
    const opacity = ["case", ["any", !dimmed, PICKED], 1, 0.4] as any
    const pickedFirst = ["case", PICKED, 0, ["get", "number"]] as any
    return {
      ring: {
        circleRadius: 10.5,
        circleColor: colors.card,
        circleStrokeColor: colors.primary,
        circleStrokeWidth: 3,
        circleOpacity: opacity,
        circleStrokeOpacity: opacity,
        circleSortKey: ["case", PICKED, 1, 0] as any
      },
      number: {
        textField: ["to-string", ["get", "number"]] as any,
        textFont: ["Noto Sans Bold"],
        textSize: 13,
        textColor: colors.text,
        textOpacity: opacity,
        textAllowOverlap: true,
        textIgnorePlacement: true,
        symbolSortKey: ["case", PICKED, 1, 0] as any
      },
      name: {
        textField: ["get", "name"] as any,
        textFont: ["Noto Sans Bold"],
        textSize: 13,
        textColor: colors.text,
        textHaloColor: colors.card,
        textHaloWidth: 2,
        textAnchor: "top" as const,
        textOffset: [0, 1.4],
        textOpacity: opacity,
        symbolSortKey: pickedFirst
      }
    }
  }, [dimmed, colors.card, colors.primary, colors.text])

  return (
    <GeoJSONSource id="stays" data={data} onPress={onPress} hitbox={ZONE_HITBOX}>
      <Layer id="stay-label" type="symbol" afterId={afterId} filter={HAS_NAME} style={styles.name} />
      <Layer id="stay-ring" type="circle" afterId="stay-label" style={styles.ring} />
      <Layer id={STAY_TOP_LAYER} type="symbol" afterId="stay-ring" style={styles.number} />
    </GeoJSONSource>
  )
}
