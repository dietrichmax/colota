/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import React, { useMemo } from "react"
import { PixelRatio, type NativeSyntheticEvent } from "react-native"
import { GeoJSONSource, Images, Layer, type PressEventWithFeatures } from "@maplibre/maplibre-react-native"
import type { ThemeColors, Trip } from "../../../types/global"
import type { Stay } from "../../../utils/timeline"
import { ringImage } from "../../../utils/ringImage"
import { ZONE_HITBOX } from "../map/mapUtils"

type Props = {
  stays: Stay[]
  pickedKey: number | null
  /** The picked or the selected trips. */
  focusedTrips: Trip[]
  /** Fades every ring except the picked stay's and those at the ends of `focusedTrips`. */
  dimmed: boolean
  colors: ThemeColors
  /** The stays whose ring MapLibre drew, so a hidden ring's name never stands under its neighbour's. */
  drawnKeys: number[]
  onPress: (event: NativeSyntheticEvent<PressEventWithFeatures>) => void
  /** The layer these are drawn above. */
  afterId: string
}

/** The stays' top layer, for a layer drawn above them. */
export const STAY_TOP_LAYER = "stay-ring"

const BRIGHT = ["any", ["get", "picked"], ["get", "beside"]]
const NAME_MAX_CHARS = 24

// Map text wraps but never ends in an ellipsis, so a long name is cut here.
function mapName(name: string): string {
  const chars = Array.from(name)
  return chars.length > NAME_MAX_CHARS ? chars.slice(0, NAME_MAX_CHARS - 1).join("") + "…" : name
}

/** Each stay as a ring with its place number and a named stay's name under its ring, hidden where it would cover another. */
export function StayLayers({ stays, pickedKey, focusedTrips, dimmed, colors, drawnKeys, onPress, afterId }: Props) {
  const data = useMemo<GeoJSON.FeatureCollection>(
    () => ({
      type: "FeatureCollection",
      features: stays.map((stay) => ({
        type: "Feature",
        properties: {
          key: stay.key,
          keyText: String(stay.key),
          number: stay.number,
          picked: stay.key === pickedKey,
          beside: focusedTrips.some(
            (trip) => stay.to.timestamp === trip.startTime || stay.from.timestamp === trip.endTime
          ),
          ...(stay.place && { name: mapName(stay.place.name) })
        },
        geometry: { type: "Point", coordinates: [stay.longitude, stay.latitude] }
      }))
    }),
    [stays, pickedKey, focusedTrips]
  )

  // Native adds an image under a name only once, so new colours need a new name.
  const ringName = `stay-ring-${colors.card}-${colors.primary}`
  const images = useMemo(
    () => ({ [ringName]: { source: ringImage(colors.card, colors.primary, PixelRatio.get()) } }),
    [ringName, colors.card, colors.primary]
  )
  const nameFilter = useMemo(
    // Native reads a number in a filter as a float, which cuts a key of 1.77e9 seconds to a multiple of 128.
    () => ["all", ["has", "name"], ["in", ["get", "keyText"], ["literal", drawnKeys.map(String)]]] as any,
    [drawnKeys]
  )

  const styles = useMemo(() => {
    const opacity = ["case", ["any", !dimmed, BRIGHT], 1, 0.4] as any
    const brightFirst = ["case", BRIGHT, 0, ["get", "number"]] as any
    const ring = { iconImage: ringName, iconOpacity: opacity, symbolSortKey: brightFirst }
    return {
      ring,
      numberedRing: {
        ...ring,
        textField: ["to-string", ["get", "number"]] as any,
        textFont: ["Noto Sans Bold"],
        textSize: 13,
        textColor: colors.text,
        textOpacity: opacity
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
        symbolSortKey: brightFirst
      }
    }
  }, [dimmed, ringName, colors.card, colors.text])

  return (
    <>
      <Images images={images} />
      {/* A source draws no symbol while a font is missing, so these show then. Else the numbered rings hide them. */}
      <GeoJSONSource id="stays-plain" data={data} onPress={onPress} hitbox={ZONE_HITBOX}>
        <Layer id="stay-ring-plain" type="symbol" afterId={afterId} style={styles.ring} />
      </GeoJSONSource>
      <GeoJSONSource id="stays" data={data} onPress={onPress} hitbox={ZONE_HITBOX}>
        {/* Under the rings, so a ring is placed first and a name that would cover one hides. */}
        <Layer id="stay-label" type="symbol" afterId="stay-ring-plain" filter={nameFilter} style={styles.name} />
        <Layer id={STAY_TOP_LAYER} type="symbol" afterId="stay-label" style={styles.numberedRing} />
      </GeoJSONSource>
    </>
  )
}
