/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import React, { useState } from "react"
import { StyleSheet, Text } from "react-native"
import { Button, Card, FieldMessage, TextField } from "../../index"
import { useTheme } from "../../../hooks/useTheme"
import { fontSizes, fonts } from "../../../styles/typography"
import { space } from "../../../constants"
import { useTranslation } from "../../../i18n/useTranslation"

const CHECKED_WORDS = 3

/** Three different word positions, in order, so the check follows the written list. */
function pickPositions(count: number): number[] {
  const positions = new Set<number>()
  while (positions.size < CHECKED_WORDS) positions.add(Math.floor(Math.random() * count))
  return [...positions].sort((a, b) => a - b)
}

type Props = { words: string[]; onPassed: () => void; onBack: () => void }

export function RecoveryWordCheck({ words, onPassed, onBack }: Props) {
  const { colors } = useTheme()
  const { t } = useTranslation()
  const [positions] = useState(() => pickPositions(words.length))
  const [answers, setAnswers] = useState<string[]>(() => Array(CHECKED_WORDS).fill(""))
  const [mismatch, setMismatch] = useState(false)

  const handleCheck = () => {
    const right = positions.every((position, i) => answers[i].trim().toLowerCase() === words[position])
    if (right) onPassed()
    else setMismatch(true)
  }

  return (
    <>
      <Card>
        <Text style={[styles.body, { color: colors.textSecondary }]}>{t("colotaServer.check.hint")}</Text>
        {positions.map((position, i) => (
          <TextField
            key={position}
            label={t("colotaServer.check.word", { n: position + 1 })}
            value={answers[i]}
            onChangeText={(text) => {
              setAnswers((current) => current.map((answer, j) => (j === i ? text : answer)))
              setMismatch(false)
            }}
            autoCapitalize="none"
            autoCorrect={false}
            // Keeps the keyboard from learning, and maybe syncing, the words.
            keyboardType="visible-password"
            importantForAutofill="no"
            testID={`check-input-${i}`}
          />
        ))}
        {mismatch && <FieldMessage variant="error">{t("colotaServer.check.mismatch")}</FieldMessage>}
      </Card>
      <Button
        title={t("colotaServer.check")}
        onPress={handleCheck}
        disabled={answers.some((answer) => answer.trim() === "")}
        testID="check-btn"
      />
      <Button title={t("colotaServer.check.back")} variant="ghost" onPress={onBack} testID="back-btn" />
    </>
  )
}

const styles = StyleSheet.create({
  body: {
    fontSize: fontSizes.body,
    ...fonts.regular,
    paddingVertical: space.sm
  }
})
