/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import React from "react"
import { StyleSheet, Text, View } from "react-native"
import { MapPin, MapPinPlus, Pencil, X } from "lucide-react-native"
import { useTheme } from "../../../hooks/useTheme"
import { fontSizes, fonts, lineHeights } from "../../../styles/typography"
import { size, space } from "../../../constants"
import { formatDuration, formatTime } from "../../../utils/geo"
import { stayTitle, type Stay } from "../../../utils/timeline"
import { Button } from "../../ui/Button"
import { Divider } from "../../ui/Divider"
import { IconButton } from "../../ui/IconButton"
import { useTranslation } from "../../../i18n/useTranslation"
import { StayRing } from "./StayRow"

export type StayCardProps = {
  stay: Stay
  onClose: () => void
  /** Each is absent while the places can't be read, so nothing names a place on a list that may lack some. */
  onName?: () => void
  onRename?: () => void
  /** Absent where a new place would sit on the named one's centre and lose the tie. */
  onNewPlace?: () => void
}

export function StayCard({ stay, onClose, onName, onRename, onNewPlace }: StayCardProps) {
  const { colors } = useTheme()
  const { t } = useTranslation()
  const from = stay.from.timestamp ?? 0
  const to = stay.to.timestamp ?? 0
  const hasActions = Boolean(onName || onRename || onNewPlace)

  return (
    <View testID="stay-card">
      <View style={styles.header}>
        <View style={styles.glyph}>
          <StayRing number={stay.number} />
        </View>
        <View style={styles.column}>
          <Text style={[styles.title, { color: colors.text }]} testID="stay-title">
            {stayTitle(stay)}
          </Text>
          <Text style={[styles.caption, { color: colors.textSecondary }]}>
            {formatTime(from)} - {formatTime(to)} · {formatDuration(to - from)}
          </Text>
        </View>
        <IconButton icon={X} accessibilityLabel={t("common.close")} onPress={onClose} testID="stay-close" />
      </View>
      {hasActions && (
        <>
          <Divider tight />
          <View style={styles.actions}>
            {onName && (
              <Button
                title={t("screen.placeEditor")}
                icon={MapPin}
                variant="secondary"
                onPress={onName}
                style={styles.action}
                testID="stay-name"
              />
            )}
            {onRename && (
              <Button
                title={t("history.stay.rename")}
                icon={Pencil}
                variant="secondary"
                onPress={onRename}
                style={styles.action}
                testID="stay-rename"
              />
            )}
            {onNewPlace && (
              <Button
                title={t("history.stay.newPlace")}
                icon={MapPinPlus}
                variant="secondary"
                onPress={onNewPlace}
                style={styles.action}
                testID="stay-new-place"
              />
            )}
          </View>
        </>
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  header: {
    flexDirection: "row",
    alignItems: "center",
    minHeight: size.row,
    paddingVertical: space.sm,
    gap: space.lg
  },
  glyph: {
    width: size.icon.md,
    alignItems: "center"
  },
  column: {
    flex: 1
  },
  title: {
    fontSize: fontSizes.label,
    ...fonts.semiBold
  },
  caption: {
    fontSize: fontSizes.description,
    lineHeight: lineHeights.description,
    ...fonts.regular,
    fontVariant: ["tabular-nums"],
    marginTop: space.xxs
  },
  actions: {
    flexDirection: "row",
    gap: space.sm,
    paddingTop: space.xs,
    paddingBottom: space.sm
  },
  action: {
    flex: 1
  }
})
