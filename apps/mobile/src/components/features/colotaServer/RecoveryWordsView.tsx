/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import React, { useState } from "react"
import { StyleSheet, Text, View } from "react-native"
import { Button, Card, FieldMessage } from "../../index"
import { RecoveryWordCheck } from "./RecoveryWordCheck"
import { useTheme } from "../../../hooks/useTheme"
import { fontSizes, fonts, type } from "../../../styles/typography"
import { space } from "../../../constants"
import { useTranslation } from "../../../i18n/useTranslation"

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

  if (step === "check") {
    return <RecoveryWordCheck words={words} onPassed={onDone} onBack={() => setStep("shown")} />
  }

  return (
    <>
      <Card>
        <View style={styles.heading}>
          <Text style={[type.title, { color: colors.text }]}>{t("colotaServer.words")}</Text>
          <Text style={[styles.body, { color: colors.textSecondary }]}>{t("colotaServer.words.hint")}</Text>
        </View>
        <FieldMessage variant="warning">{t("colotaServer.words.warning")}</FieldMessage>
        {step === "shown" ? (
          <View style={styles.words} testID="words">
            {words.map((word, i) => (
              <View key={i} style={styles.word}>
                <Text style={[styles.body, styles.position, { color: colors.textSecondary }]}>{i + 1}</Text>
                <Text style={[styles.body, { color: colors.text }]}>{word}</Text>
              </View>
            ))}
          </View>
        ) : (
          <Button
            title={t("colotaServer.words.reveal")}
            variant="secondary"
            onPress={() => setStep("shown")}
            testID="reveal-btn"
          />
        )}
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
  heading: {
    paddingVertical: space.sm,
    gap: space.xxs
  },
  body: {
    fontSize: fontSizes.body,
    ...fonts.regular
  },
  words: {
    flexDirection: "row",
    flexWrap: "wrap",
    paddingVertical: space.sm,
    rowGap: space.sm
  },
  word: {
    width: "50%",
    flexDirection: "row",
    gap: space.sm
  },
  position: {
    minWidth: space.xl,
    textAlign: "right"
  }
})
