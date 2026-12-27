/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import React from "react"
import { StyleSheet, Text, View } from "react-native"
import { useTheme } from "../../hooks/useTheme"
import { space } from "../../constants"
import { fonts, fontSizes, lineHeights } from "../../styles/typography"
import { Button } from "./Button"
import { DialogShell } from "./DialogShell"
import { Divider } from "./Divider"
import { ListItem } from "./ListItem"
import { t } from "../../i18n/t"

type IconComponent = React.ComponentType<{ size?: number; color?: string; strokeWidth?: number }>

export type ChoiceOption<K> = {
  key: K
  label: string
  sub?: string
  testID: string
}

type ChoiceDialogProps<K> = {
  visible: boolean
  title: string
  message: string
  options: ChoiceOption<K>[]
  /** The glyph every row ends in, naming what a tap does. */
  trailingIcon: IconComponent
  cancelTestID: string
  onSelect: (key: K) => void
  onRequestClose: () => void
}

/** A pick among more than two options: a row each above one Cancel, so Cancel never reads as another option. */
export function ChoiceDialog<K extends string | number>({
  visible,
  title,
  message,
  options,
  trailingIcon,
  cancelTestID,
  onSelect,
  onRequestClose
}: ChoiceDialogProps<K>) {
  const { colors } = useTheme()

  return (
    <DialogShell
      visible={visible}
      title={title}
      onRequestClose={onRequestClose}
      footer={<Button variant="ghost" title={t("common.cancel")} onPress={onRequestClose} testID={cancelTestID} />}
    >
      <Text style={[styles.message, { color: colors.textSecondary }]}>{message}</Text>
      <View style={styles.rows}>
        {options.map((option, i) => (
          <React.Fragment key={option.key}>
            {i > 0 && <Divider tight />}
            <ListItem
              label={option.label}
              sub={option.sub}
              trailingIcon={trailingIcon}
              onPress={() => onSelect(option.key)}
              testID={option.testID}
            />
          </React.Fragment>
        ))}
      </View>
    </DialogShell>
  )
}

const styles = StyleSheet.create({
  message: {
    fontSize: fontSizes.body,
    lineHeight: lineHeights.body,
    ...fonts.regular,
    marginBottom: space.sm
  },
  // A row cancels a card's lg inset; the dialog pads xl, so the rows step out the remaining sm to reach its edge.
  rows: {
    marginHorizontal: -space.sm
  }
})
