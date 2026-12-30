/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import React, { useEffect, useState } from "react"
import { AppState, StyleSheet, Text, useWindowDimensions, View } from "react-native"
import { Eye, TriangleAlert } from "lucide-react-native"
import { radius } from "@colota/shared"
import { Button, Card, Intro, SectionTitle } from "../../index"
import { RecoveryWordCheck } from "./RecoveryWordCheck"
import { useTheme } from "../../../hooks/useTheme"
import { fontSizes, fonts, lineHeights } from "../../../styles/typography"
import { size, space } from "../../../constants"
import { useTranslation } from "../../../i18n/useTranslation"
import ColotaServerService from "../../../services/ColotaServerService"

// As wide as a tabular digit, so the words after 1 to 9 line up with the words after 10 to 24.
const FIGURE_SPACE = " "
// Above this text size a word no longer fits half the card and two columns stop lining up.
const ONE_COLUMN_FONT_SCALE = 1.3

type Props = {
  words: string[]
  /** A new account asks for three of the words back before it lets go. */
  mustCheck: boolean
  onDone: () => void
}

export function RecoveryWordsView({ words, mustCheck, onDone }: Props) {
  const { colors } = useTheme()
  const { t } = useTranslation()
  const [step, setStep] = useState<"hidden" | "shown" | "check">("hidden")
  const { fontScale } = useWindowDimensions()

  // Recents gets no picture of this page, and the words hide again once the app leaves the foreground.
  useEffect(() => {
    ColotaServerService.hideFromRecents(true)
    const leaving = AppState.addEventListener("change", (state) => {
      if (state !== "active") setStep((now) => (now === "shown" ? "hidden" : now))
    })
    return () => {
      leaving.remove()
      ColotaServerService.hideFromRecents(false)
    }
  }, [])

  if (step === "check") {
    return <RecoveryWordCheck words={words} onPassed={onDone} onBack={() => setStep("shown")} />
  }

  const oneColumn = fontScale > ONE_COLUMN_FONT_SCALE
  const perColumn = oneColumn ? words.length : Math.ceil(words.length / 2)
  const columns = oneColumn ? [words] : [words.slice(0, perColumn), words.slice(perColumn)]

  return (
    <>
      <Intro>{t("colotaServer.words.hint")}</Intro>
      <SectionTitle>{t("colotaServer.words")}</SectionTitle>
      <Card>
        <View style={styles.stack}>
          <View style={styles.warning}>
            <TriangleAlert size={size.icon.md} color={colors.warning} />
            <Text style={[styles.warningText, { color: colors.text }]}>{t("colotaServer.words.warning")}</Text>
          </View>
          {step === "shown" ? (
            <View style={[styles.well, { backgroundColor: colors.well }]} testID="words">
              {columns.map((column, c) => (
                <View key={c} style={styles.column} testID={`words-column-${c}`}>
                  {column.map((word, i) => {
                    const position = c * perColumn + i + 1
                    return (
                      <View key={position} style={styles.word}>
                        <Text style={[styles.position, { color: colors.textSecondary }]}>
                          {String(position).padStart(2, FIGURE_SPACE)}
                        </Text>
                        <Text style={[styles.wordText, { color: colors.text }]}>{word}</Text>
                      </View>
                    )
                  })}
                </View>
              ))}
            </View>
          ) : (
            <Button
              title={t("colotaServer.words.reveal")}
              variant="secondary"
              icon={Eye}
              onPress={() => setStep("shown")}
              testID="reveal-btn"
            />
          )}
        </View>
      </Card>
      {mustCheck ? (
        <Button
          title={t("colotaServer.words.written")}
          onPress={() => setStep("check")}
          disabled={step === "hidden"}
          testID="written-btn"
        />
      ) : (
        <Button title={t("colotaServer.words.done")} onPress={onDone} testID="done-btn" />
      )}
    </>
  )
}

const styles = StyleSheet.create({
  stack: {
    gap: space.lg
  },
  warning: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: space.md
  },
  warningText: {
    flex: 1,
    fontSize: fontSizes.caption,
    ...fonts.regular,
    lineHeight: lineHeights.caption
  },
  well: {
    flexDirection: "row",
    gap: space.lg,
    paddingVertical: space.md,
    paddingHorizontal: space.lg,
    borderRadius: radius.sm
  },
  column: {
    flex: 1,
    gap: space.sm
  },
  word: {
    flexDirection: "row",
    alignItems: "baseline",
    gap: space.sm
  },
  position: {
    fontSize: fontSizes.caption,
    ...fonts.regular,
    fontVariant: ["tabular-nums"]
  },
  wordText: {
    flexShrink: 1,
    fontSize: fontSizes.label,
    ...fonts.medium
  }
})
