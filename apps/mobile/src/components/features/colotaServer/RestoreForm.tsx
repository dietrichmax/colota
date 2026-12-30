/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import React, { useEffect, useRef, useState } from "react"
import { StyleSheet, View } from "react-native"
import { Button, Card, Description, FieldMessage, TextField } from "../../index"
import { space } from "../../../constants"
import { useTranslation } from "../../../i18n/useTranslation"
import type { TranslationKey } from "../../../i18n/options"
import { t as translate } from "../../../i18n/t"
import ColotaServerService, { type WordsCheck } from "../../../services/ColotaServerService"
import { showAlert } from "../../../services/modalService"
import { logger } from "../../../utils/logger"
import { accountError, passwordError } from "./accountErrors"
import { wordFieldProps } from "./wordFieldProps"

const WORDS = 24

/** What a failed takeover tells the user beyond the password field. */
function restoreError(code: string | undefined, withWords: boolean): TranslationKey | null {
  if (code === "E_WRONG_SEED")
    return withWords ? "colotaServer.restore.err.otherWords" : "colotaServer.restore.err.copy"
  if (code === "E_WORDS") return "colotaServer.restore.mismatch"
  return accountError(code)
}

type Props = {
  /** The server holds the seed wrapped with the password, so the password alone is enough. */
  wrappedKey: boolean
  onRestored: () => Promise<void>
  /** The server no longer holds what the form asked for, so the screen reads the account again. */
  onAccountChanged: () => void
}

/** Takes the paired account over from its other phone with the password, and the recovery words when needed. */
export function RestoreForm({ wrappedKey, onRestored, onAccountChanged }: Props) {
  const { t } = useTranslation()
  const [useWords, setUseWords] = useState(false)
  const [password, setPassword] = useState("")
  const [passwordProblem, setPasswordProblem] = useState<string | null>(null)
  const [text, setText] = useState("")
  const [check, setCheck] = useState<WordsCheck>({ count: 0, unknown: [], valid: false })
  const [busy, setBusy] = useState(false)
  // A second tap before the re-render would otherwise open a second unlock prompt and a second switch.
  const busyRef = useRef(false)
  // A check that comes back after a newer keystroke would show an old count.
  const latest = useRef("")
  const withWords = useWords || !wrappedKey

  // Recents gets no picture of the words typed here.
  useEffect(() => {
    if (!withWords) return
    ColotaServerService.hideFromRecents(true)
    return () => ColotaServerService.hideFromRecents(false)
  }, [withWords])

  const handleChange = async (value: string) => {
    setText(value)
    latest.current = value
    try {
      const result = await ColotaServerService.checkWords(value)
      if (latest.current === value) setCheck(result)
    } catch (err) {
      logger.error("[ColotaServer] Checking the words failed:", err)
    }
  }

  const handleRestore = async () => {
    if (busyRef.current) return
    busyRef.current = true
    setBusy(true)
    setPasswordProblem(null)
    try {
      await ColotaServerService.restore(withWords ? text : "", password, translate("colotaServer.unlock"))
      await onRestored()
    } catch (err) {
      const { code, message } = err as { code?: string; message?: string }
      if (code === "E_REFUSED" && message === "404") {
        onAccountChanged()
        return
      }
      const fieldError = passwordError(code, message)
      if (fieldError) {
        setPasswordProblem(fieldError)
        return
      }
      if (code === "E_WRONG_SEED" && !withWords) setUseWords(true)
      const key = restoreError(code, withWords)
      if (!key) return
      logger.error("[ColotaServer] Restoring failed:", code)
      showAlert(translate("common.error"), translate(key), "error")
    } finally {
      busyRef.current = false
      setBusy(false)
    }
  }

  const problem =
    check.count >= WORDS && check.unknown.length > 0
      ? t("colotaServer.restore.unknown", { words: check.unknown.join(", ") })
      : check.count > WORDS
        ? t("colotaServer.restore.tooMany")
        : check.count === WORDS && !check.valid
          ? t("colotaServer.restore.mismatch")
          : undefined

  return (
    <>
      <Card>
        <View style={styles.fields}>
          <Description>{t(withWords ? "colotaServer.restore.wordsHint" : "colotaServer.restore.hint")}</Description>
          {withWords && (
            <View>
              <TextField
                label={t("colotaServer.words")}
                value={text}
                onChangeText={handleChange}
                multiline
                error={problem}
                {...wordFieldProps}
                testID="restore-input"
              />
              <FieldMessage>{t("colotaServer.restore.count", { count: check.count })}</FieldMessage>
            </View>
          )}
          <TextField
            label={t("colotaServer.browser.password")}
            value={password}
            onChangeText={(value) => {
              setPassword(value)
              setPasswordProblem(null)
            }}
            error={passwordProblem ?? undefined}
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="password"
            secure
            testID="restore-password"
          />
        </View>
      </Card>
      <Button
        title={t("colotaServer.restore")}
        onPress={handleRestore}
        disabled={password.length === 0 || (withWords && !check.valid)}
        loading={busy}
        testID="restore-btn"
      />
      {wrappedKey && (
        <Button
          title={t(useWords ? "colotaServer.restore.usePassword" : "colotaServer.restore.useWords")}
          variant="ghost"
          onPress={() => setUseWords(!useWords)}
          testID="restore-mode-btn"
        />
      )}
    </>
  )
}

const styles = StyleSheet.create({
  fields: {
    gap: space.lg
  }
})
