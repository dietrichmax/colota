/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import React, { useRef, useState } from "react"
import { ActivityIndicator, StyleSheet, View } from "react-native"
import { Button, Card, Description, Intro, SectionTitle, StateLine, TextField } from "../../index"
import { useTheme } from "../../../hooks/useTheme"
import { space } from "../../../constants"
import { useTranslation } from "../../../i18n/useTranslation"
import { t as translate } from "../../../i18n/t"
import ColotaServerService from "../../../services/ColotaServerService"
import { showAlert } from "../../../services/modalService"
import { logger } from "../../../utils/logger"
import { accountError, passwordError } from "./accountErrors"

type Props = {
  /** The server's host while it hasn't said whether it holds a wrapped key: the card waits for it instead of asking. */
  waitingFor?: string
  /** The step of its own after a new account's word check: the hint opens the screen and Set up is its action. */
  primary?: boolean
  onTurnedOn: () => void
}

/** Stores the seed wrapped with the password on the server, so a browser or a new phone opens the history with it. */
export function BrowserReadingCard({ waitingFor, primary = false, onTurnedOn }: Props) {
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
      {primary && <Intro>{t("colotaServer.browser.hint")}</Intro>}
      <SectionTitle>{t("colotaServer.browser")}</SectionTitle>
      {waitingFor !== undefined ? (
        <Card rows>
          <StateLine
            icon={<ActivityIndicator size="small" color={colors.textLight} />}
            iconColor={colors.textLight}
            label={t("colotaServer.browser.waiting")}
            caption={waitingFor}
            testID="browser-waiting"
          />
        </Card>
      ) : (
        <Card>
          <View style={styles.fields}>
            {!primary && <Description>{t("colotaServer.browser.hint")}</Description>}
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
          </View>
        </Card>
      )}
      {waitingFor === undefined && (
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
  fields: {
    gap: space.lg
  }
})
