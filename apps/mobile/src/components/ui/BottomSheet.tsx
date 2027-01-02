/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import React, { useMemo, useState } from "react"
import {
  Animated,
  KeyboardAvoidingView,
  Modal,
  PanResponder,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View
} from "react-native"
import { radius } from "@colota/shared"
import { useSafeAreaInsets } from "react-native-safe-area-context"
import { useTheme } from "../../hooks/useTheme"
import { type } from "../../styles/typography"
import { elevation, size, space } from "../../constants"
import { useTranslation } from "../../i18n/useTranslation"

type BottomSheetProps = {
  visible: boolean
  title: string
  onRequestClose: () => void
  children: React.ReactNode
}

/** A few choices at the bottom of the screen. A press above it, Back or a pull on its header closes it. */
export function BottomSheet({ visible, title, onRequestClose, children }: BottomSheetProps) {
  const { colors } = useTheme()
  const { t } = useTranslation()
  const insets = useSafeAreaInsets()
  const [lowered] = useState(() => new Animated.Value(0))

  const pan = useMemo(() => {
    const back = () => Animated.spring(lowered, { toValue: 0, bounciness: 0, useNativeDriver: true }).start()
    return PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onPanResponderMove: (_, { dy }) => lowered.setValue(Math.max(0, dy)),
      onPanResponderRelease: (_, { dy }) => (dy > size.touch ? onRequestClose() : back()),
      onPanResponderTerminate: back
    }).panHandlers
  }, [lowered, onRequestClose])

  return (
    <Modal
      transparent
      statusBarTranslucent
      navigationBarTranslucent
      visible={visible}
      animationType="fade"
      onShow={() => lowered.setValue(0)}
      onRequestClose={onRequestClose}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t("common.close")}
        style={[StyleSheet.absoluteFill, { backgroundColor: colors.overlay }]}
        onPress={onRequestClose}
      />
      <KeyboardAvoidingView behavior="padding" pointerEvents="box-none" style={styles.room}>
        <Animated.View
          style={[
            styles.sheet,
            {
              backgroundColor: colors.surfaceRaised,
              paddingBottom: insets.bottom,
              paddingLeft: insets.left,
              paddingRight: insets.right,
              transform: [{ translateY: lowered }]
            }
          ]}
        >
          <View {...pan}>
            <View style={[styles.bar, { backgroundColor: colors.border }]} />
            <Text accessibilityRole="header" style={[styles.title, { color: colors.text }]}>
              {title}
            </Text>
          </View>
          <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled" persistentScrollbar>
            {children}
          </ScrollView>
        </Animated.View>
      </KeyboardAvoidingView>
    </Modal>
  )
}

const styles = StyleSheet.create({
  room: {
    flex: 1
  },
  sheet: {
    marginTop: "auto",
    maxHeight: "80%",
    borderTopLeftRadius: radius.lg,
    borderTopRightRadius: radius.lg,
    elevation: elevation.overlay
  },
  bar: {
    alignSelf: "center",
    width: size.touch - space.lg,
    height: space.xs,
    borderRadius: radius.pill,
    marginVertical: space.sm
  },
  title: {
    ...type.title,
    paddingHorizontal: space.xl,
    paddingTop: space.sm,
    paddingBottom: space.md
  },
  content: {
    paddingHorizontal: space.md,
    paddingBottom: space.xl
  }
})
