/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import React, { useCallback, useEffect, useRef, useState } from "react"
import { ActivityIndicator, DeviceEventEmitter, ScrollView, StyleSheet, View } from "react-native"
import { useFocusEffect } from "@react-navigation/native"
import { CircleAlert, KeyRound, Server } from "lucide-react-native"
import { useTheme } from "../hooks/useTheme"
import { useTracking } from "../contexts/TrackingProvider"
import {
  Button,
  Card,
  Container,
  Description,
  Divider,
  Intro,
  ListItem,
  SectionTitle,
  SpinningLoader,
  StateLine
} from "../components"
import { PairingForm } from "../components/features/colotaServer/PairingForm"
import { RecoveryWordsView } from "../components/features/colotaServer/RecoveryWordsView"
import { RestoreForm } from "../components/features/colotaServer/RestoreForm"
import { accountError } from "../components/features/colotaServer/accountErrors"
import { BrowserReadingCard } from "../components/features/colotaServer/BrowserReadingCard"
import { LiveLinksCard } from "../components/features/colotaServer/LiveLinksCard"
import { SyncNowCard } from "../components/features/colotaServer/SyncNowCard"
import { UnpairButton } from "../components/features/colotaServer/UnpairButton"
import ColotaServerService, { type PairingState, type SyncStatus } from "../services/ColotaServerService"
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
  // A removed phone can only unpair, an outdated app goes on under a note.
  const [pairing, setPairing] = useState<PairingState>("paired")
  const removed = pairing === "removed"
  // The account the server paired this phone with, so the owner sees whose it is.
  const [email, setEmail] = useState<string | null>(null)
  // Bumped by every read of the server, so an answer that lands after a newer read is dropped.
  const serverTurn = useRef(0)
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
      return wrappedKeyNow.current
    })
    if (turn === wrappedKeyTurn.current) putWrappedKey(value)
  }, [putWrappedKey])

  const onSync = useCallback(() => {
    readStatus()
    if (accountNow.current === "own" && wrappedKeyNow.current !== true) readWrappedKey()
  }, [readStatus, readWrappedKey])

  const readServer = useCallback(async () => {
    const turn = ++serverTurn.current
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
      if (turn !== serverTurn.current) return
      setAccount(hasAccount ? "own" : keys ? "other" : "none")
      setServer(paired)
      readStatus()
      if (hasAccount) readWrappedKey()
      else putWrappedKey(keys?.wrappedKey ?? null)
      // Asked after the screen shows, so an offline phone doesn't wait for the server's timeout.
      const device = paired
        ? await ColotaServerService.pairingState().catch((err) => {
            logger.error("[ColotaServer] Failed to read the device:", err?.code)
            return null
          })
        : null
      if (turn !== serverTurn.current) return
      setPairing(device?.state ?? "paired")
      // A failed read keeps the last one, so the line doesn't change while the phone is offline.
      if (!paired) setEmail(null)
      else if (device) setEmail(device.email)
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
    await ColotaServerService.syncNow().catch((err) => logger.error("[ColotaServer] First sync failed:", err))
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
  const host = server ? (setupEndpointHost(server) ?? server) : ""

  const serverLine = (
    <StateLine
      icon={Server}
      iconColor={colors.textSecondary}
      label={host}
      caption={email ?? server ?? ""}
      testID="server-line"
    />
  )

  const problemCard = (problem: "removed" | "outdated") => (
    <Card rows>
      <StateLine
        icon={CircleAlert}
        iconColor={problem === "removed" ? colors.error : colors.warning}
        label={t(`colotaServer.status.${problem}`)}
        caption={host}
        testID={`${problem}-line`}
      />
      <Divider tight />
      <View style={styles.detail}>
        <Description>{t(`colotaServer.${problem}`)}</Description>
      </View>
    </Card>
  )

  return (
    <Container>
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        {server && pairing === "outdated" && !recovery && !askPassword && (
          <View style={styles.section}>{problemCard("outdated")}</View>
        )}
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
            <BrowserReadingCard waitingFor={wrappedKey === null ? host : undefined} primary onTurnedOn={passwordSet} />
            <Button
              title={t("colotaServer.browser.skip")}
              variant="ghost"
              onPress={skipPassword}
              testID="browser-skip-btn"
            />
          </>
        ) : server && removed ? (
          <>
            <View style={styles.section}>
              <SectionTitle>{t("common.server")}</SectionTitle>
              {problemCard("removed")}
            </View>
            {unpairButton}
          </>
        ) : server && account === "own" ? (
          <>
            <View style={styles.section} testID="server-section">
              <SectionTitle>{t("common.server")}</SectionTitle>
              <SyncNowCard status={statusLine}>{serverLine}</SyncNowCard>
            </View>
            {wrappedKey === false && (
              <View style={styles.section}>
                <BrowserReadingCard onTurnedOn={passwordSet} />
              </View>
            )}
            <View style={styles.section} testID="live-section">
              <LiveLinksCard />
            </View>
            <View style={styles.section}>
              <Card rows>
                <ListItem
                  icon={KeyRound}
                  trailingIcon={busy ? SpinningLoader : undefined}
                  label={t("colotaServer.words")}
                  onPress={handleShowWords}
                  testID="show-words-row"
                />
              </Card>
            </View>
            {unpairButton}
          </>
        ) : server && account === "other" ? (
          <>
            <View style={styles.section}>
              <SectionTitle>{t("common.server")}</SectionTitle>
              <Card rows>{serverLine}</Card>
            </View>
            <View style={styles.section}>
              <RestoreForm wrappedKey={wrappedKey === true} onRestored={startSync} onAccountChanged={readServer} />
            </View>
            {unpairButton}
          </>
        ) : server ? (
          <>
            <Intro>{t("colotaServer.create.hint")}</Intro>
            <View style={styles.section}>
              <SectionTitle>{t("common.server")}</SectionTitle>
              <Card rows>{serverLine}</Card>
              <Button title={t("colotaServer.create")} onPress={handleCreate} loading={busy} testID="create-btn" />
            </View>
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
    paddingBottom: space.xxl
  },
  section: {
    marginBottom: space.xl
  },
  detail: {
    paddingVertical: space.lg
  },
  loading: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center"
  }
})
