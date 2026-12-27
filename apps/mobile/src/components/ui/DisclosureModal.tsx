/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import React, { useState, useRef, useEffect } from "react"
import { View, Text, StyleSheet } from "react-native"
import { useTheme } from "../../hooks/useTheme"
import { fontSizes, fonts, lineHeights, type } from "../../styles/typography"
import { radius } from "@colota/shared"
import { size, space } from "../../constants"
import { useTranslation } from "../../i18n/useTranslation"
import { Button } from "./Button"
import { DialogShell } from "./DialogShell"

interface DisclosureModalProps {
  icon: React.ReactNode
  title: string
  paragraphs: string[]
  confirmLabel: string
  registerCallback: (cb: () => Promise<boolean>) => void
}

/**
 * Reusable themed disclosure modal.
 *
 * Renders a centered card with an icon, title, body paragraphs,
 * and "Not Now" / confirm buttons. The caller registers a callback
 * that, when invoked, shows the modal and resolves with the user's choice.
 */
export function DisclosureModal({ icon, title, paragraphs, confirmLabel, registerCallback }: DisclosureModalProps) {
  const { colors } = useTheme()
  const { t } = useTranslation()
  const [visible, setVisible] = useState(false)
  const resolveRef = useRef<((agreed: boolean) => void) | null>(null)

  useEffect(() => {
    registerCallback(
      () =>
        new Promise<boolean>((resolve) => {
          resolveRef.current = resolve
          setVisible(true)
        })
    )
  }, [registerCallback])

  const answer = (agreed: boolean) => {
    setVisible(false)
    resolveRef.current?.(agreed)
    resolveRef.current = null
  }

  return (
    <DialogShell
      visible={visible}
      dismissible={false}
      onRequestClose={() => {}}
      footer={
        <View style={styles.buttons}>
          <Button
            variant="ghost"
            color={colors.textSecondary}
            title={t("disclosure.notNow")}
            onPress={() => answer(false)}
            style={styles.button}
          />
          <Button title={confirmLabel} onPress={() => answer(true)} style={styles.button} />
        </View>
      }
    >
      <View style={[styles.iconContainer, { backgroundColor: colors.primary + "15" }]}>{icon}</View>
      <Text style={[styles.title, { color: colors.text }]}>{title}</Text>
      {paragraphs.map((text, i) => (
        <Text key={i} style={[styles.body, i > 0 && styles.bodySpaced, { color: colors.textSecondary }]}>
          {text}
        </Text>
      ))}
    </DialogShell>
  )
}

const styles = StyleSheet.create({
  iconContainer: {
    width: size.emptyIcon,
    height: size.emptyIcon,
    borderRadius: radius.pill,
    justifyContent: "center",
    alignItems: "center",
    alignSelf: "center",
    marginBottom: space.lg
  },
  title: {
    ...type.title,
    textAlign: "center",
    marginBottom: space.lg
  },
  body: {
    fontSize: fontSizes.body,
    ...fonts.regular,
    lineHeight: lineHeights.body
  },
  bodySpaced: {
    marginTop: space.sm
  },
  // Side by side where both labels fit, else stacked with the confirming button on top.
  buttons: {
    flex: 1,
    flexDirection: "row",
    flexWrap: "wrap-reverse",
    columnGap: space.md
  },
  button: {
    flexGrow: 1,
    minWidth: "45%",
    maxWidth: "100%"
  }
})
