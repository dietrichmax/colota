/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import React, { useRef, useState } from "react"
import { StyleSheet, Text } from "react-native"
import { Button, Card, SectionTitle, TextField } from "../../index"
import { useTheme } from "../../../hooks/useTheme"
import { fontSizes, fonts } from "../../../styles/typography"
import { space } from "../../../constants"
import { useTranslation } from "../../../i18n/useTranslation"
import type { TranslationKey } from "../../../i18n/options"
import { t as translate } from "../../../i18n/t"
import ColotaServerService from "../../../services/ColotaServerService"
import { showAlert } from "../../../services/modalService"
import { formatDateWithYear } from "../../../utils/geo"
import { logger } from "../../../utils/logger"
import { accountError } from "./accountErrors"

/** What the password field says about a refusal; the server's status comes as the message of `E_REFUSED`. */
function passwordError(code: string | undefined, status: string | undefined): TranslationKey | null {
  if (code === "E_REFUSED" && status === "403") return "colotaServer.browser.err.wrong"
  if (code === "E_REFUSED" && status === "409") return "colotaServer.browser.err.changed"
  // Wrong passwords count like wrong logins of the account.
  if (code === "E_RATE_LIMITED") return "colotaServer.browser.err.limited"
  return null
}

type Props = {
  /** When this phone last turned it on, in Unix seconds, null if never. */
  wrappedAt: number | null
  onTurnedOn: () => void
}

/** Lets a browser read the history with the password, by storing the recovery key wrapped with it on the server. */
export function BrowserReadingCard({ wrappedAt, onTurnedOn }: Props) {
  const { colors } = useTheme()
  const { t } = useTranslation()
  const [again, setAgain] = useState(false)
  const [password, setPassword] = useState("")
  const [error, setError] = useState<TranslationKey | null>(null)
  const [busy, setBusy] = useState(false)
  // A second tap before the re-render would otherwise open a second unlock prompt.
  const busyRef = useRef(false)
  const since = wrappedAt === null || again ? null : formatDateWithYear(wrappedAt)
  const asking = since === null

  const handleTurnOn = async () => {
    if (busyRef.current) return
    busyRef.current = true
    setBusy(true)
    setError(null)
    try {
      await ColotaServerService.turnOnBrowserReading(password, translate("colotaServer.unlock"))
      setPassword("")
      setAgain(false)
      onTurnedOn()
    } catch (err) {
      const { code, message } = err as { code?: string; message?: string }
      const fieldError = passwordError(code, message)
      if (fieldError) {
        setError(fieldError)
        return
      }
      const key = accountError(code)
      if (!key) return
      logger.error("[ColotaServer] Turning on reading in the browser failed:", code)
      showAlert(translate("common.error"), translate(key), "error")
    } finally {
      busyRef.current = false
      setBusy(false)
    }
  }

  return (
    <>
      <SectionTitle>{t("colotaServer.browser")}</SectionTitle>
      <Card>
        <Text style={[styles.body, { color: colors.textSecondary }]}>
          {since ? t("colotaServer.browser.on", { date: since }) : t("colotaServer.browser.hint")}
        </Text>
        {asking && (
          <TextField
            label={t("colotaServer.browser.password")}
            value={password}
            onChangeText={(value) => {
              setPassword(value)
              setError(null)
            }}
            error={error ? t(error) : undefined}
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="password"
            secure
            testID="browser-password"
          />
        )}
      </Card>
      {asking ? (
        <Button
          title={t("colotaServer.browser.turnOn")}
          variant="secondary"
          onPress={handleTurnOn}
          disabled={password.length === 0}
          loading={busy}
          testID="browser-turn-on-btn"
        />
      ) : (
        <Button
          title={t("colotaServer.browser.again")}
          variant="ghost"
          onPress={() => setAgain(true)}
          testID="browser-again-btn"
        />
      )}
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
