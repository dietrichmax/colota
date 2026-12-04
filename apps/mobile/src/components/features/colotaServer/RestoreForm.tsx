/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import React, { useRef, useState } from "react"
import { StyleSheet, Text } from "react-native"
import { Button, Card, FieldMessage, TextField } from "../../index"
import { useTheme } from "../../../hooks/useTheme"
import { fontSizes, fonts } from "../../../styles/typography"
import { space } from "../../../constants"
import { useTranslation } from "../../../i18n/useTranslation"
import type { TranslationKey } from "../../../i18n/options"
import { t as translate } from "../../../i18n/t"
import ColotaServerService, { type WordsCheck } from "../../../services/ColotaServerService"
import { showAlert } from "../../../services/modalService"
import { logger } from "../../../utils/logger"
import { accountError } from "./accountErrors"
import { wordFieldProps } from "./wordFieldProps"

const WORDS = 24

/** What a failed takeover tells the user; the server's status comes as the message of `E_REFUSED`. */
function restoreError(code: string | undefined, status: string | undefined): TranslationKey | null {
  if (code === "E_REFUSED" && status === "400") return "colotaServer.restore.err.words"
  if (code === "E_REFUSED" && status === "409") return "colotaServer.restore.err.inUse"
  if (code === "E_HISTORY") return "colotaServer.restore.err.history"
  if (code === "E_WORDS") return "colotaServer.restore.mismatch"
  return accountError(code)
}

type Props = {
  onRestored: () => Promise<void>
  /** The account has no phone yet after all, so this one creates it instead. */
  onNoPhone: () => void
}

/** Takes the paired account over from its other phone with the 24 recovery words. */
export function RestoreForm({ onRestored, onNoPhone }: Props) {
  const { colors } = useTheme()
  const { t } = useTranslation()
  const [text, setText] = useState("")
  const [check, setCheck] = useState<WordsCheck>({ count: 0, unknown: [], valid: false })
  const [busy, setBusy] = useState(false)
  // A second tap before the re-render would otherwise open a second unlock prompt and a second switch.
  const busyRef = useRef(false)
  // A check that comes back after a newer keystroke would show an old count.
  const latest = useRef("")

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
    try {
      await ColotaServerService.restore(text, translate("colotaServer.unlock"))
      await onRestored()
    } catch (err) {
      const { code, message } = err as { code?: string; message?: string }
      if (code === "E_REFUSED" && message === "404") {
        onNoPhone()
        return
      }
      const key = restoreError(code, message)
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
        <Text style={[styles.body, { color: colors.textSecondary }]}>{t("colotaServer.restore.hint")}</Text>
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
      </Card>
      <Button
        title={t("colotaServer.restore")}
        onPress={handleRestore}
        disabled={!check.valid}
        loading={busy}
        testID="restore-btn"
      />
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
