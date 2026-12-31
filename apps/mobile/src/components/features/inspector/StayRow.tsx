/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import React from "react"
import { StyleSheet, Text, useWindowDimensions, View } from "react-native"
import { EllipsisVertical } from "lucide-react-native"
import { radius } from "@colota/shared"
import { useTheme } from "../../../hooks/useTheme"
import { fontSizes, fonts } from "../../../styles/typography"
import { size, space } from "../../../constants"
import { formatDuration, formatTime } from "../../../utils/geo"
import { stayLabel, stayTitle, type Stay } from "../../../utils/timeline"
import { useTranslation } from "../../../i18n/useTranslation"
import { showChoice } from "../../../services/modalService"
import { IconButton } from "../../ui/IconButton"
import { TimelineRow } from "./TimelineRow"

/** The ring a stay's place number sits in, the mark the map draws the stay with. */
function StayRing({ number }: { number: number }) {
  const { colors } = useTheme()
  const { fontScale } = useWindowDimensions()
  const diameter = Math.round(size.icon.md * Math.max(fontScale, 1))
  return (
    <View
      style={[
        styles.ring,
        { width: diameter, height: diameter, borderColor: colors.primary, backgroundColor: colors.card }
      ]}
    >
      <Text style={[styles.number, { color: colors.text }]}>{number}</Text>
    </View>
  )
}

export type StayActions = {
  /** All three are missing while the places can't be read, so no place is added to an incomplete list. */
  onName?: () => void
  onEdit?: () => void
  /** Missing where the stay would keep the old name even with a new place. */
  onNewPlace?: () => void
}

type StayRowProps = {
  stay: Stay
  disabled: boolean
  open: boolean
  onPress: () => void
  actions: StayActions
}

export function StayRow({ stay, disabled, open, onPress, actions }: StayRowProps) {
  const { t } = useTranslation()
  const { onName, onEdit, onNewPlace } = actions
  const from = stay.from.timestamp ?? 0
  const to = stay.to.timestamp ?? 0
  const name = stayTitle(stay)
  const options = [
    onEdit && { text: t("history.stay.edit", { name }), run: onEdit },
    onNewPlace && { text: t("history.stay.elsewhere", { name }), run: onNewPlace }
  ].filter((option) => !!option)

  const openMenu = async () => {
    const choice = await showChoice({
      title: name,
      message: t(onNewPlace ? "history.stay.menu.messageElsewhere" : "history.stay.menu.message", { name }),
      variant: "info",
      buttons: [...options.map(({ text }) => ({ text })), { text: t("common.cancel"), style: "secondary" }]
    })
    options[choice]?.run()
  }

  return (
    <TimelineRow
      glyph={<StayRing number={stay.number} />}
      title={name}
      time={`${formatTime(from)} - ${formatTime(to)}`}
      detail={formatDuration(to - from)}
      open={open}
      disabled={disabled}
      action={open && onName ? { label: t("screen.placeEditor"), onPress: onName, testID: "stay-name" } : undefined}
      trailing={
        open && options.length > 0 ? (
          <View style={styles.more}>
            <IconButton
              icon={EllipsisVertical}
              accessibilityLabel={t("history.action.more")}
              onPress={openMenu}
              testID="stay-more"
            />
          </View>
        ) : undefined
      }
      accessibilityLabel={stayLabel(stay)}
      accessibilityHint={open ? undefined : t("history.stay.hint")}
      onPress={onPress}
      testID={`stay-row-${stay.key}`}
    />
  )
}

const styles = StyleSheet.create({
  ring: {
    borderRadius: radius.pill,
    borderWidth: 3,
    alignItems: "center",
    justifyContent: "center"
  },
  number: {
    fontSize: fontSizes.micro,
    ...fonts.bold
  },
  more: {
    marginEnd: space.md
  }
})
