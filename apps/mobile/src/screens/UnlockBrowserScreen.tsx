/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { ActivityIndicator, ScrollView, StyleSheet, Text, View } from "react-native"
import { useTheme } from "../hooks/useTheme"
import { Button, Card, Container } from "../components"
import { accountError } from "../components/features/colotaServer/accountErrors"
import { fontSizes, fonts } from "../styles/typography"
import ColotaServerService from "../services/ColotaServerService"
import { logger } from "../utils/logger"
import { readUnlockLink } from "../utils/unlockLink"
import { space } from "../constants"
import type { RootScreenProps } from "../types/navigation"
import type { TranslationKey } from "../i18n/options"
import { useTranslation } from "../i18n/useTranslation"
import { t as translate } from "../i18n/t"

type State =
  | { kind: "loading" }
  | { kind: "ready"; browser: string | null }
  | { kind: "done" }
  | { kind: "failed"; message: TranslationKey; retry: boolean }

/** What a refusal tells the owner, and whether trying the same code again can help. */
function failure(err: unknown): { message: TranslationKey; retry: boolean } | null {
  const { code, message } = err as { code?: string; message?: string }
  if (code === "E_REFUSED" && message === "404") return { message: "unlockBrowser.err.gone", retry: false }
  const key = accountError(code)
  if (!key) return null
  return { message: key, retry: code !== "E_REFUSED" && code !== "E_NO_WORDS" }
}

/**
 * Opened by the `colota://unlock` link the browser shows as a QR code: names the browser and sends it the recovery key
 * once the owner confirms, so it reads the history without the password.
 */
export function UnlockBrowserScreen({ route, navigation }: RootScreenProps<"Unlock Browser">) {
  const { colors } = useTheme()
  const { t } = useTranslation()
  const [state, setState] = useState<State>({ kind: "loading" })
  const [busy, setBusy] = useState(false)
  // A second tap before the re-render would otherwise open a second unlock prompt.
  const busyRef = useRef(false)
  const { id, key } = route.params ?? {}
  const link = useMemo(() => readUnlockLink(id, key), [id, key])

  const load = useCallback(async () => {
    if (!link) return setState({ kind: "failed", message: "unlockBrowser.err.link", retry: false })
    setState({ kind: "loading" })
    try {
      if (!(await ColotaServerService.getServer())) {
        return setState({ kind: "failed", message: "unlockBrowser.err.notPaired", retry: false })
      }
      if (!(await ColotaServerService.hasAccount())) {
        return setState({ kind: "failed", message: "unlockBrowser.err.noAccount", retry: false })
      }
      setState({ kind: "ready", browser: await ColotaServerService.readUnlockRequest(link.id, link.key) })
    } catch (err) {
      logger.error("[UnlockBrowser] Reading the unlock request failed:", (err as { code?: string }).code)
      setState({ kind: "failed", ...(failure(err) ?? { message: "colotaServer.err.account", retry: true }) })
    }
  }, [link])

  useEffect(() => {
    load()
  }, [load])

  const handleUnlock = async () => {
    if (!link || busyRef.current) return
    busyRef.current = true
    setBusy(true)
    try {
      await ColotaServerService.unlockBrowser(link.id, link.key, translate("colotaServer.unlock"))
      setState({ kind: "done" })
    } catch (err) {
      const failed = failure(err)
      if (!failed) return
      logger.error("[UnlockBrowser] Unlocking the browser failed:", (err as { code?: string }).code)
      setState({ kind: "failed", ...failed })
    } finally {
      busyRef.current = false
      setBusy(false)
    }
  }

  const close = () => navigation.popTo("Dashboard")

  if (state.kind === "loading") {
    return (
      <Container>
        <View style={styles.loading}>
          <ActivityIndicator size="large" color={colors.primary} />
        </View>
      </Container>
    )
  }

  return (
    <Container>
      <ScrollView contentContainerStyle={styles.content}>
        {state.kind === "ready" ? (
          <>
            <Card>
              <Text style={[styles.title, { color: colors.text }]}>
                {state.browser ? t("unlockBrowser.ask", { browser: state.browser }) : t("unlockBrowser.askUnnamed")}
              </Text>
              <Text style={[styles.body, { color: colors.textSecondary }]}>{t("unlockBrowser.warning")}</Text>
            </Card>
            <Button title={t("unlockBrowser.unlock")} onPress={handleUnlock} loading={busy} testID="unlock-btn" />
            <Button title={t("common.cancel")} variant="ghost" onPress={close} testID="cancel-btn" />
          </>
        ) : (
          <>
            <Card>
              <Text style={[styles.body, { color: colors.text }]} testID="unlock-message">
                {state.kind === "done" ? t("unlockBrowser.done") : t(state.message)}
              </Text>
            </Card>
            {state.kind === "failed" && state.retry && (
              <Button title={t("error.retry")} variant="secondary" onPress={load} testID="retry-btn" />
            )}
            <Button
              title={state.kind === "done" ? t("colotaServer.words.done") : t("common.close")}
              variant={state.kind === "done" ? "primary" : "ghost"}
              onPress={close}
              testID="close-btn"
            />
          </>
        )}
      </ScrollView>
    </Container>
  )
}

const styles = StyleSheet.create({
  content: {
    paddingHorizontal: space.lg,
    paddingTop: space.lg,
    paddingBottom: space.xxl,
    gap: space.md
  },
  loading: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center"
  },
  title: {
    fontSize: fontSizes.body,
    ...fonts.semiBold,
    paddingTop: space.sm
  },
  body: {
    fontSize: fontSizes.body,
    ...fonts.regular,
    paddingVertical: space.sm
  }
})
