/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import React, { useCallback, useRef, useState } from "react"
import { ActivityIndicator, ScrollView, StyleSheet, Text, View } from "react-native"
import { useFocusEffect } from "@react-navigation/native"
import { useTheme } from "../hooks/useTheme"
import { useTracking } from "../contexts/TrackingProvider"
import { Button, Card, Container } from "../components"
import { PairingForm } from "../components/features/colotaServer/PairingForm"
import { RecoveryWordsView } from "../components/features/colotaServer/RecoveryWordsView"
import { ServerAddress } from "../components/features/colotaServer/ServerAddress"
import { SyncNowButton } from "../components/features/colotaServer/SyncNowButton"
import { fontSizes, fonts } from "../styles/typography"
import ColotaServerService from "../services/ColotaServerService"
import NativeLocationService from "../services/NativeLocationService"
import { showAlert } from "../services/modalService"
import { logger } from "../utils/logger"
import { setupEndpointHost } from "../utils/setupConfig"
import { space } from "../constants"
import type { RootScreenProps } from "../types/navigation"
import { useTranslation } from "../i18n/useTranslation"
import type { TranslationKey } from "../i18n/options"
import { t as translate } from "../i18n/t"

/** What a failed account read or unlock tells the user, or null when they cancelled the unlock themselves. */
function accountError(code: string | undefined): TranslationKey | null {
  if (code === "E_CANCELLED") return null
  if (code === "E_NO_LOCK") return "colotaServer.err.noLock"
  if (code === "E_NO_WORDS") return "colotaServer.err.noWords"
  if (code === "E_REFUSED") return "colotaServer.err.removed"
  if (code === "E_RATE_LIMITED") return "colotaServer.err.busy"
  if (code === "E_RETRY") return "colotaServer.err.offline"
  return "colotaServer.err.account"
}

export function ColotaServerScreen({ route }: RootScreenProps<"Colota Server">) {
  const { colors } = useTheme()
  const { t } = useTranslation()
  const { restartTracking } = useTracking()
  // undefined until the first read lands, so the screen never offers pairing to a paired phone.
  const [server, setServer] = useState<string | null | undefined>(undefined)
  const [account, setAccount] = useState(false)
  const [busy, setBusy] = useState(false)
  // A second tap before the re-render would otherwise clear `busy` while the first prompt is open.
  const busyRef = useRef(false)
  const [recovery, setRecovery] = useState<{ words: string[]; mustCheck: boolean } | null>(null)

  const readServer = useCallback(async () => {
    try {
      const paired = await ColotaServerService.getServer()
      const hasAccount = paired
        ? await ColotaServerService.hasAccount().catch((err) => {
            logger.error("[ColotaServer] Failed to read the account:", err)
            return false
          })
        : false
      setAccount(hasAccount)
      setServer(paired)
    } catch (err) {
      logger.error("[ColotaServer] Failed to read the pairing:", err)
      setServer(null)
    }
  }, [])

  useFocusEffect(
    useCallback(() => {
      readServer()
    }, [readServer])
  )

  const failAccount = (step: string, err: unknown) => {
    const { code } = err as { code?: string }
    const key = accountError(code)
    if (!key) return
    logger.error(`[ColotaServer] ${step} failed:`, code)
    showAlert(translate("common.error"), translate(key), "error")
  }

  const startBusy = () => {
    if (busyRef.current) return false
    busyRef.current = true
    setBusy(true)
    return true
  }

  const endBusy = () => {
    busyRef.current = false
    setBusy(false)
  }

  const handleCreate = async () => {
    if (!startBusy()) return
    try {
      if (await ColotaServerService.accountHasKeys()) {
        showAlert(translate("colotaServer.taken.title"), translate("colotaServer.taken.message"))
        return
      }
      const words = await ColotaServerService.createAccount(translate("colotaServer.unlock"))
      setRecovery({ words, mustCheck: true })
      setAccount(true)
      // The service starts the upload loop only on a full start, so a running one is restarted.
      await restartTracking().catch((err) => logger.error("[ColotaServer] Restart failed:", err))
      await NativeLocationService.manualFlush().catch((err) => logger.error("[ColotaServer] First sync failed:", err))
    } catch (err) {
      failAccount("Creating the account", err)
    } finally {
      endBusy()
    }
  }

  const handleShowWords = async () => {
    if (!startBusy()) return
    try {
      const words = await ColotaServerService.showWords(translate("colotaServer.unlock"))
      setRecovery({ words, mustCheck: false })
    } catch (err) {
      failAccount("Showing the words", err)
    } finally {
      endBusy()
    }
  }

  if (server === undefined) {
    return (
      <Container>
        <View style={styles.loading}>
          <ActivityIndicator size="large" color={colors.primary} />
        </View>
      </Container>
    )
  }

  const pairedCard = server ? (
    <Card>
      <ServerAddress label={t("colotaServer.paired")} host={setupEndpointHost(server) ?? server} address={server} />
    </Card>
  ) : null

  return (
    <Container>
      <ScrollView contentContainerStyle={styles.content}>
        {recovery ? (
          <RecoveryWordsView words={recovery.words} mustCheck={recovery.mustCheck} onDone={() => setRecovery(null)} />
        ) : server && account ? (
          <>
            {pairedCard}
            <SyncNowButton />
            <Button
              title={t("colotaServer.words.show")}
              variant="ghost"
              onPress={handleShowWords}
              loading={busy}
              testID="show-words-btn"
            />
          </>
        ) : server ? (
          <>
            {pairedCard}
            <Text style={[styles.label, { color: colors.textSecondary }]}>{t("colotaServer.create.hint")}</Text>
            <Button title={t("colotaServer.create")} onPress={handleCreate} loading={busy} testID="create-btn" />
          </>
        ) : (
          <PairingForm params={route.params} onPaired={readServer} />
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
  label: {
    fontSize: fontSizes.body,
    ...fonts.regular
  }
})
