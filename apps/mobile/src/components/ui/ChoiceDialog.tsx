/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import React from "react"
import { ScrollView, StyleSheet, Text, View } from "react-native"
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
      fitScreen
      onRequestClose={onRequestClose}
      footer={<Button variant="ghost" title={t("common.cancel")} onPress={onRequestClose} testID={cancelTestID} />}
    >
      <ScrollView style={styles.scroll} contentContainerStyle={styles.content} persistentScrollbar>
        {/* Needed for scrolling: the card's Pressable otherwise keeps a swipe that starts on the message. */}
        <View onStartShouldSetResponder={() => true}>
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
        </View>
      </ScrollView>
    </DialogShell>
  )
}

const styles = StyleSheet.create({
  // A scroll view clips, so it spans the card's padding too, or it would cut the rows' press at the dialog's inset.
  scroll: {
    flexGrow: 0,
    marginHorizontal: -space.xl
  },
  content: {
    paddingHorizontal: space.xl
  },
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
