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
import { t as translate } from "../../../i18n/t"
import ColotaServerService from "../../../services/ColotaServerService"
import { showAlert } from "../../../services/modalService"
import { logger } from "../../../utils/logger"
import { accountError, passwordError } from "./accountErrors"

type Props = {
  /** Until the server says it holds no wrapped key, the card says it waits instead of asking. */
  waiting?: boolean
  /** Set up as the step's only action. */
  primary?: boolean
  onTurnedOn: () => void
}

/** Stores the seed wrapped with the password on the server, so a browser or a new phone opens the history with it. */
export function BrowserReadingCard({ waiting = false, primary = false, onTurnedOn }: Props) {
  const { colors } = useTheme()
  const { t } = useTranslation()
  const [password, setPassword] = useState("")
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  // A second tap before the re-render would otherwise open a second unlock prompt.
  const busyRef = useRef(false)

  const handleTurnOn = async () => {
    if (busyRef.current) return
    busyRef.current = true
    setBusy(true)
    setError(null)
    try {
      await ColotaServerService.turnOnBrowserReading(password, translate("colotaServer.unlock"))
      setPassword("")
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
      logger.error("[ColotaServer] Storing the wrapped key failed:", code)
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
        <Text style={[styles.body, { color: colors.textSecondary }]}>{t("colotaServer.browser.hint")}</Text>
        {waiting ? (
          <Text style={[styles.body, { color: colors.textSecondary }]} testID="browser-waiting">
            {t("colotaServer.browser.waiting")}
          </Text>
        ) : (
          <TextField
            label={t("colotaServer.browser.password")}
            value={password}
            onChangeText={(value) => {
              setPassword(value)
              setError(null)
            }}
            error={error ?? undefined}
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="password"
            secure
            testID="browser-password"
          />
        )}
      </Card>
      {!waiting && (
        <Button
          title={t("colotaServer.browser.setUp")}
          variant={primary ? "primary" : "secondary"}
          onPress={handleTurnOn}
          disabled={password.length === 0}
          loading={busy}
          testID="browser-set-up-btn"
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
