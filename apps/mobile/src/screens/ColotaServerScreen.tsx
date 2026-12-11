/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import React, { useCallback, useEffect, useRef, useState } from "react"
import { ActivityIndicator, DeviceEventEmitter, ScrollView, StyleSheet, Text, View } from "react-native"
import { useFocusEffect } from "@react-navigation/native"
import { useTheme } from "../hooks/useTheme"
import { useTracking } from "../contexts/TrackingProvider"
import { Button, Card, Container, FieldMessage } from "../components"
import { PairingForm } from "../components/features/colotaServer/PairingForm"
import { RecoveryWordsView } from "../components/features/colotaServer/RecoveryWordsView"
import { RestoreForm } from "../components/features/colotaServer/RestoreForm"
import { accountError } from "../components/features/colotaServer/accountErrors"
import { BrowserReadingCard } from "../components/features/colotaServer/BrowserReadingCard"
import { LiveLinksCard } from "../components/features/colotaServer/LiveLinksCard"
import { ServerAddress } from "../components/features/colotaServer/ServerAddress"
import { SyncNowButton } from "../components/features/colotaServer/SyncNowButton"
import { UnpairButton } from "../components/features/colotaServer/UnpairButton"
import { fontSizes, fonts } from "../styles/typography"
import ColotaServerService, { type SyncStatus } from "../services/ColotaServerService"
import NativeLocationService from "../services/NativeLocationService"
import { showAlert } from "../services/modalService"
import { describeSyncStatus } from "../utils/colotaSyncStatus"
import { logger } from "../utils/logger"
import { setupEndpointHost } from "../utils/setupConfig"
import { space } from "../constants"
import type { RootScreenProps } from "../types/navigation"
import { useTranslation } from "../i18n/useTranslation"
import { t as translate } from "../i18n/t"

export function ColotaServerScreen({ route }: RootScreenProps<"Colota Server">) {
  const { colors } = useTheme()
  const { t } = useTranslation()
  const { restartTracking } = useTracking()
  // undefined until the first read lands, so the screen never offers pairing to a paired phone.
  const [server, setServer] = useState<string | null | undefined>(undefined)
  // "other" while the account records on another phone, so this one takes it over instead of creating it.
  const [account, setAccount] = useState<"none" | "other" | "own">("none")
  // The server removed this phone or another phone took over, so it can only unpair.
  const [removed, setRemoved] = useState(false)
  const [busy, setBusy] = useState(false)
  // A second tap before the re-render would otherwise clear `busy` while the first prompt is open.
  const busyRef = useRef(false)
  const [recovery, setRecovery] = useState<{ words: string[]; mustCheck: boolean } | null>(null)
  const [status, setStatus] = useState<SyncStatus | null>(null)
  // Whether the server holds the seed wrapped with the password, for this phone's account or the one it takes over;
  // null until it says.
  const [wrappedKey, setWrappedKey] = useState<boolean | null>(null)
  // Bumped by every read and change of it, so an answer that lands after a newer one is dropped.
  const wrappedKeyTurn = useRef(0)
  // The sync listener reads these without subscribing again on every change.
  const wrappedKeyNow = useRef<boolean | null>(null)
  const accountNow = useRef(account)
  // Right after a new account's word check, the screen asks for the password before it goes on.
  const [askPassword, setAskPassword] = useState(false)

  useEffect(() => {
    accountNow.current = account
  }, [account])

  const readStatus = useCallback(async () => {
    try {
      setStatus(await ColotaServerService.getStatus())
    } catch (err) {
      logger.error("[ColotaServer] Failed to read the sync status:", err)
    }
  }, [])

  const putWrappedKey = useCallback((value: boolean | null) => {
    wrappedKeyTurn.current++
    wrappedKeyNow.current = value
    setWrappedKey(value)
  }, [])

  const readWrappedKey = useCallback(async () => {
    const turn = ++wrappedKeyTurn.current
    const value = await ColotaServerService.hasWrappedKey().catch((err) => {
      logger.error("[ColotaServer] Failed to read the account:", err?.code)
      return null
    })
    if (turn === wrappedKeyTurn.current) putWrappedKey(value)
  }, [putWrappedKey])

  const onSync = useCallback(() => {
    readStatus()
    if (accountNow.current === "own" && wrappedKeyNow.current !== true) readWrappedKey()
  }, [readStatus, readWrappedKey])

  const readServer = useCallback(async () => {
    try {
      const paired = await ColotaServerService.getServer()
      const hasAccount = paired
        ? await ColotaServerService.hasAccount().catch((err) => {
            logger.error("[ColotaServer] Failed to read the account:", err)
            return false
          })
        : false
      const keys =
        paired && !hasAccount
          ? await ColotaServerService.accountKeys().catch((err) => {
              logger.error("[ColotaServer] Failed to read the account's keys:", err?.code)
              return null
            })
          : null
      setAccount(hasAccount ? "own" : keys ? "other" : "none")
      setServer(paired)
      readStatus()
      if (hasAccount) readWrappedKey()
      else putWrappedKey(keys?.wrappedKey ?? null)
      // Asked after the screen shows, so an offline phone doesn't wait for the server's timeout.
      setRemoved(
        paired
          ? await ColotaServerService.isRemoved().catch((err) => {
              logger.error("[ColotaServer] Failed to read the device:", err?.code)
              return false
            })
          : false
      )
    } catch (err) {
      logger.error("[ColotaServer] Failed to read the pairing:", err)
      setServer(null)
    }
  }, [readStatus, readWrappedKey, putWrappedKey])

  useFocusEffect(
    useCallback(() => {
      readServer()
      const sub = DeviceEventEmitter.addListener("onColotaSync", onSync)
      return () => sub.remove()
    }, [readServer, onSync])
  )

  const failAccount = (step: string, err: unknown) => {
    const { code } = err as { code?: string }
    const key = accountError(code)
    if (!key) return
    logger.error(`[ColotaServer] ${step} failed:`, code)
    showAlert(translate("common.error"), translate(key), "error")
  }

  const passwordSet = () => {
    putWrappedKey(true)
    setAskPassword(false)
  }

  const skipPassword = () => {
    setAskPassword(false)
    readWrappedKey()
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
      const keys = await ColotaServerService.accountKeys()
      if (keys) {
        putWrappedKey(keys.wrappedKey)
        setAccount("other")
        return
      }
      const words = await ColotaServerService.createAccount(translate("colotaServer.unlock"))
      setRecovery({ words, mustCheck: true })
      await startSync()
    } catch (err) {
      failAccount("Creating the account", err)
    } finally {
      endBusy()
    }
  }

  const startSync = async () => {
    setAccount("own")
    // The service starts the upload loop only on a full start, so a running one is restarted.
    await restartTracking().catch((err) => logger.error("[ColotaServer] Restart failed:", err))
    await NativeLocationService.manualFlush().catch((err) => logger.error("[ColotaServer] First sync failed:", err))
    readWrappedKey()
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

  const unpairButton = (
    <UnpairButton hasWords={account === "own"} onShowWords={handleShowWords} onUnpaired={readServer} />
  )

  const statusLine = account === "own" && !removed && status ? describeSyncStatus(status) : null

  const pairedCard = server ? (
    <Card>
      <ServerAddress label={t("colotaServer.paired")} host={setupEndpointHost(server) ?? server} address={server} />
      {statusLine && <FieldMessage variant={statusLine.tone}>{statusLine.text}</FieldMessage>}
    </Card>
  ) : null

  return (
    <Container>
      <ScrollView contentContainerStyle={styles.content}>
        {recovery ? (
          <RecoveryWordsView
            words={recovery.words}
            mustCheck={recovery.mustCheck}
            onDone={() => {
              setRecovery(null)
              setAskPassword(recovery.mustCheck)
            }}
          />
        ) : askPassword ? (
          <>
            <BrowserReadingCard waiting={wrappedKey === null} primary onTurnedOn={passwordSet} />
            <Button
              title={t("colotaServer.browser.skip")}
              variant="ghost"
              onPress={skipPassword}
              testID="browser-skip-btn"
            />
          </>
        ) : server && removed ? (
          <>
            {pairedCard}
            <Text style={[styles.label, { color: colors.textSecondary }]}>{t("colotaServer.removed")}</Text>
            {unpairButton}
          </>
        ) : server && account === "own" ? (
          <>
            {pairedCard}
            <SyncNowButton />
            {wrappedKey === false && <BrowserReadingCard onTurnedOn={passwordSet} />}
            <Button
              title={t("colotaServer.words.show")}
              variant="secondary"
              onPress={handleShowWords}
              loading={busy}
              testID="show-words-btn"
            />
            <LiveLinksCard />
            {unpairButton}
          </>
        ) : server && account === "other" ? (
          <>
            {pairedCard}
            <RestoreForm wrappedKey={wrappedKey === true} onRestored={startSync} onAccountChanged={readServer} />
            {unpairButton}
          </>
        ) : server ? (
          <>
            {pairedCard}
            <Text style={[styles.label, { color: colors.textSecondary }]}>{t("colotaServer.create.hint")}</Text>
            <Button title={t("colotaServer.create")} onPress={handleCreate} loading={busy} testID="create-btn" />
            {unpairButton}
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
