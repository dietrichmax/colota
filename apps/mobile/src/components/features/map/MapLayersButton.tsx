/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import React, { useCallback, useState } from "react"
import { Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from "react-native"
import { radius } from "@colota/shared"
import { Check, Image, Layers, Map as MapIcon, type LucideIcon } from "lucide-react-native"
import { useTheme } from "../../../hooks/useTheme"
import type { MapLayers } from "../../../hooks/useMapLayers"
import { fonts, fontSizes } from "../../../styles/typography"
import { size, space, STATE_LAYER_ALPHA } from "../../../constants"
import { useTranslation } from "../../../i18n/useTranslation"
import { BottomSheet } from "../../ui/BottomSheet"
import { MapActionButton } from "./MapActionButton"
import { attributionHost } from "./MapAttribution"

type Props = {
  layers: MapLayers
  /** The address of the basemap's style. */
  basemap: string
  style: StyleProp<ViewStyle>
}

/** Opens the sheet that switches the map between the basemap and the server's layers. */
export function MapLayersButton({ layers: { layers, picked, pick }, basemap, style }: Props) {
  const { colors } = useTheme()
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const close = useCallback(() => setOpen(false), [])

  const row = (key: string, label: string, sub: string, Icon: LucideIcon, selected: boolean, onPick: () => void) => (
    <Pressable
      key={key}
      accessibilityRole="radio"
      accessibilityState={{ checked: selected }}
      accessibilityLabel={`${label}, ${sub}`}
      android_ripple={{ color: colors.text + STATE_LAYER_ALPHA }}
      style={[styles.row, selected && { backgroundColor: colors.primaryContainer }]}
      onPress={() => {
        close()
        onPick()
      }}
    >
      <Icon size={size.icon.md} color={selected ? colors.text : colors.textLight} />
      <View style={styles.text}>
        <Text style={[styles.label, { color: colors.text }]}>{label}</Text>
        <Text style={[styles.sub, { color: selected ? colors.text : colors.textSecondary }]} numberOfLines={1}>
          {sub}
        </Text>
      </View>
      {selected && <Check size={size.icon.md} color={colors.text} />}
    </Pressable>
  )

  return (
    <>
      <MapActionButton
        onPress={() => setOpen(true)}
        anchored={false}
        style={style}
        accessibilityRole="button"
        accessibilityLabel={t("map.layers")}
      >
        <Layers size={size.icon.md} color={colors.textLight} />
      </MapActionButton>

      <BottomSheet visible={open} title={t("map.layers")} onRequestClose={close}>
        <View accessibilityRole="radiogroup">
          {row("basemap", t("map.layers.basemap"), attributionHost(basemap), MapIcon, !picked, () => pick(null))}
          {layers.map((layer) =>
            row(
              layer.id,
              layer.name,
              t("map.layers.fromServer"),
              layer.type === "style" ? MapIcon : Image,
              layer.id === picked?.id,
              () => pick(layer)
            )
          )}
        </View>
        <Text style={[styles.note, { color: colors.textSecondary }]}>{t("map.layers.saved")}</Text>
      </BottomSheet>
    </>
  )
}

const styles = StyleSheet.create({
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.lg,
    minHeight: size.row,
    paddingVertical: space.md,
    paddingHorizontal: space.lg,
    borderRadius: radius.sm,
    overflow: "hidden"
  },
  text: {
    flex: 1
  },
  label: {
    fontSize: fontSizes.label,
    ...fonts.semiBold,
    marginBottom: space.xxs
  },
  sub: {
    fontSize: fontSizes.description,
    ...fonts.regular
  },
  note: {
    fontSize: fontSizes.description,
    ...fonts.regular,
    paddingHorizontal: space.md,
    paddingTop: space.md
  }
})
