/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { ActivityIndicator, BackHandler, ScrollView, StyleSheet, View } from "react-native"
import { CircleAlert, CircleCheckBig, Monitor } from "lucide-react-native"
import { useTheme } from "../hooks/useTheme"
import { Button, Card, Container, Description, Divider, FieldMessage, StateLine } from "../components"
import { accountError } from "../components/features/colotaServer/accountErrors"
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
  | { kind: "ready" }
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
 * Opened by the browser's `colota://unlock` link, from its QR code or its Open in Colota button on this phone: names the
 * browser and sends it the recovery key once the owner confirms, so it reads the history without the password.
 */
export function UnlockBrowserScreen(props: RootScreenProps<"Unlock Browser">) {
  const { id, key } = props.route.params ?? {}
  // A new link starts the page over, so nothing read or sent for the link before shows under it.
  return <UnlockRequest key={`${id}.${key}`} {...props} />
}

function UnlockRequest({ route, navigation }: RootScreenProps<"Unlock Browser">) {
  const { colors } = useTheme()
  const { t } = useTranslation()
  const [state, setState] = useState<State>({ kind: "loading" })
  // The name the browser sent with its request, null until a read of this link brings one; Try again keeps it.
  const [browser, setBrowser] = useState<string | null>(null)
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
      const name = await ColotaServerService.readUnlockRequest(link.id)
      if (name) setBrowser(name)
      setState({ kind: "ready" })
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

  // Back to the app the link was opened from, as Android's back does on the Dashboard.
  const close = () => {
    navigation.popTo("Dashboard")
    BackHandler.exitApp()
  }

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
            <Card rows>
              <StateLine
                icon={Monitor}
                iconColor={colors.textSecondary}
                label={browser ?? t("unlockBrowser.unnamed")}
                caption={t("unlockBrowser.ask")}
                testID="unlock-request"
              />
              <View style={styles.caveat}>
                <FieldMessage variant="warning">{t("unlockBrowser.warning")}</FieldMessage>
              </View>
            </Card>
            <Button title={t("unlockBrowser.unlock")} onPress={handleUnlock} loading={busy} testID="unlock-btn" />
            <Button title={t("common.cancel")} variant="ghost" onPress={close} disabled={busy} testID="cancel-btn" />
          </>
        ) : state.kind === "done" ? (
          <>
            <Card rows>
              <StateLine
                icon={CircleCheckBig}
                iconColor={colors.success}
                label={t("unlockBrowser.done")}
                caption={t("unlockBrowser.done.caption")}
                testID="unlock-result"
              />
            </Card>
            <Button title={t("colotaServer.words.done")} onPress={close} testID="close-btn" />
          </>
        ) : (
          <>
            <Card rows>
              <StateLine
                icon={CircleAlert}
                iconColor={colors.error}
                label={t("unlockBrowser.failed")}
                caption={browser ?? undefined}
                testID="unlock-result"
              />
              <Divider tight />
              <View style={styles.detail}>
                <Description>{t(state.message)}</Description>
              </View>
            </Card>
            {state.retry && <Button title={t("error.retry")} variant="secondary" onPress={load} testID="retry-btn" />}
            <Button title={t("common.close")} variant="ghost" onPress={close} testID="close-btn" />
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
    paddingBottom: space.xxl
  },
  loading: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center"
  },
  caveat: {
    paddingBottom: space.lg
  },
  detail: {
    paddingVertical: space.lg
  }
})
