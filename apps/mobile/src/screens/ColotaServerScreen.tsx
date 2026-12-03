/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import React, { useCallback, useEffect, useRef, useState } from "react"
import { ActivityIndicator, ScrollView, StyleSheet, Text, View } from "react-native"
import { useFocusEffect } from "@react-navigation/native"
import { useTheme } from "../hooks/useTheme"
import { useTracking } from "../contexts/TrackingProvider"
import { Button, Card, Container, FieldMessage, TextField } from "../components"
import { fontSizes, fonts, type } from "../styles/typography"
import ColotaServerService from "../services/ColotaServerService"
import NativeLocationService from "../services/NativeLocationService"
import { showAlert } from "../services/modalService"
import { logger } from "../utils/logger"
import { parsePairingLink, readPairing, type PairingLink } from "../utils/pairingLink"
import { setupEndpointHost } from "../utils/setupConfig"
import { space } from "../constants"
import type { RootScreenProps } from "../types/navigation"
import { useTranslation } from "../i18n/useTranslation"
import type { TranslationKey } from "../i18n/options"
import { t as translate } from "../i18n/t"

/** What a failed pairing tells the user to do next, by the code `ColotaServerModule` rejects with. */
function pairingError(code: string | undefined, status: string): TranslationKey {
  if (code === "E_REFUSED") return status === "404" ? "colotaServer.err.used" : "colotaServer.err.refused"
  if (code === "E_RATE_LIMITED") return "colotaServer.err.rateLimited"
  if (code === "E_RETRY") return "colotaServer.err.noAnswer"
  return "colotaServer.err.failed"
}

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

const CHECKED_WORDS = 3

/** Three different word positions, in order, so the check follows the written list. */
function pickPositions(count: number): number[] {
  const positions = new Set<number>()
  while (positions.size < CHECKED_WORDS) positions.add(Math.floor(Math.random() * count))
  return [...positions].sort((a, b) => a - b)
}

/** The recovery words on screen: hidden or shown, with the check a new account must pass, or that check. */
type WordsView =
  | { step: "hidden" | "shown"; words: string[]; mustCheck: boolean }
  | { step: "check"; words: string[]; positions: number[] }

export function ColotaServerScreen({ route }: RootScreenProps<"Colota Server">) {
  const { colors } = useTheme()
  const { t } = useTranslation()
  const { restartTracking } = useTracking()
  // undefined until the first read lands, so the screen never offers pairing to a paired phone.
  const [server, setServer] = useState<string | null | undefined>(undefined)
  const [draft, setDraft] = useState("")
  const [draftError, setDraftError] = useState<TranslationKey | null>(null)
  const [link, setLink] = useState<PairingLink | null>(null)
  const [pairing, setPairing] = useState(false)
  const [account, setAccount] = useState(false)
  const [busy, setBusy] = useState(false)
  // A second tap before the re-render would otherwise clear `busy` while the first prompt is open.
  const busyRef = useRef(false)
  const [syncing, setSyncing] = useState(false)
  const [synced, setSynced] = useState(false)
  const [view, setView] = useState<WordsView | null>(null)
  const [answers, setAnswers] = useState<string[]>([])
  const [mismatch, setMismatch] = useState(false)

  // Checked before the host is offered, so nobody confirms an address the app will never send to.
  const offer = useCallback(async (candidate: PairingLink | null) => {
    if (!candidate) return setDraftError("colotaServer.link.invalid")
    if (!(await NativeLocationService.isValidEndpointProtocol(candidate.server))) {
      return setDraftError("connection.endpoint.publicHttp")
    }
    setDraftError(null)
    setDraft("")
    setLink(candidate)
  }, [])

  const params = route.params
  useEffect(() => {
    if (params) offer(readPairing(params.server, params.code))
  }, [params, offer])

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

  const handleContinue = () => offer(parsePairingLink(draft))

  const handlePair = async () => {
    if (!link || pairing) return
    setPairing(true)
    try {
      await ColotaServerService.pair(link.server, link.code)
      setLink(null)
      await readServer()
    } catch (err) {
      const { code, message } = err as { code?: string; message?: string }
      logger.error("[ColotaServer] Failed to pair:", code)
      showAlert(translate("common.error"), translate(pairingError(code, message ?? "")), "error")
    } finally {
      setPairing(false)
    }
  }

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
      setView({ step: "hidden", words, mustCheck: true })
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
      setView({ step: "hidden", words, mustCheck: false })
    } catch (err) {
      failAccount("Showing the words", err)
    } finally {
      endBusy()
    }
  }

  const handleSyncNow = async () => {
    if (syncing) return
    setSyncing(true)
    try {
      await NativeLocationService.manualFlush()
      setSynced(true)
    } catch (err) {
      logger.error("[ColotaServer] Sync now failed:", err)
      setSynced(false)
      showAlert(translate("common.error"), translate("colotaServer.err.sync"), "error")
    } finally {
      setSyncing(false)
    }
  }

  const startCheck = (words: string[]) => {
    setView({ step: "check", words, positions: pickPositions(words.length) })
    setAnswers(Array(CHECKED_WORDS).fill(""))
    setMismatch(false)
  }

  const handleCheck = (words: string[], positions: number[]) => {
    const right = positions.every((position, i) => answers[i].trim().toLowerCase() === words[position])
    if (right) setView(null)
    else setMismatch(true)
  }

  const renderAddress = (label: string, host: string, address: string) => (
    <View style={styles.address}>
      <Text style={[styles.label, { color: colors.textSecondary }]}>{label}</Text>
      <Text style={[type.title, { color: colors.text }]}>{host}</Text>
      <Text style={[type.mono, { color: colors.textSecondary }]}>{address}</Text>
    </View>
  )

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
    <Card>{renderAddress(t("colotaServer.paired"), setupEndpointHost(server) ?? server, server)}</Card>
  ) : null

  const renderWords = (shown: Extract<WordsView, { mustCheck: boolean }>) => (
    <>
      <Card>
        <View style={styles.address}>
          <Text style={[type.title, { color: colors.text }]}>{t("colotaServer.words")}</Text>
          <Text style={[styles.label, { color: colors.textSecondary }]}>{t("colotaServer.words.hint")}</Text>
        </View>
        <FieldMessage variant="warning">{t("colotaServer.words.warning")}</FieldMessage>
        {shown.step === "shown" ? (
          <View style={styles.words} testID="words">
            {shown.words.map((word, i) => (
              <View key={i} style={styles.word}>
                <Text style={[styles.label, styles.position, { color: colors.textSecondary }]}>{i + 1}</Text>
                <Text style={[styles.label, { color: colors.text }]}>{word}</Text>
              </View>
            ))}
          </View>
        ) : (
          <Button
            title={t("colotaServer.words.reveal")}
            variant="secondary"
            onPress={() => setView({ ...shown, step: "shown" })}
            testID="reveal-btn"
          />
        )}
      </Card>
      {shown.mustCheck ? (
        <Button
          title={t("colotaServer.words.written")}
          onPress={() => startCheck(shown.words)}
          disabled={shown.step === "hidden"}
          testID="written-btn"
        />
      ) : (
        <Button title={t("colotaServer.words.done")} onPress={() => setView(null)} testID="done-btn" />
      )}
    </>
  )

  const renderCheck = ({ words, positions }: Extract<WordsView, { step: "check" }>) => (
    <>
      <Card>
        <Text style={[styles.label, styles.address, { color: colors.textSecondary }]}>
          {t("colotaServer.check.hint")}
        </Text>
        {positions.map((position, i) => (
          <TextField
            key={position}
            label={t("colotaServer.check.word", { n: position + 1 })}
            value={answers[i]}
            onChangeText={(text) => {
              setAnswers((current) => current.map((answer, j) => (j === i ? text : answer)))
              setMismatch(false)
            }}
            autoCapitalize="none"
            autoCorrect={false}
            // Keeps the keyboard from learning, and maybe syncing, the words.
            keyboardType="visible-password"
            importantForAutofill="no"
            testID={`check-input-${i}`}
          />
        ))}
        {mismatch && <FieldMessage variant="error">{t("colotaServer.check.mismatch")}</FieldMessage>}
      </Card>
      <Button
        title={t("colotaServer.check")}
        onPress={() => handleCheck(words, positions)}
        disabled={answers.some((answer) => answer.trim() === "")}
        testID="check-btn"
      />
      <Button
        title={t("colotaServer.check.back")}
        variant="ghost"
        onPress={() => setView({ step: "shown", words, mustCheck: true })}
        testID="back-btn"
      />
    </>
  )

  return (
    <Container>
      <ScrollView contentContainerStyle={styles.content}>
        {view ? (
          view.step === "check" ? (
            renderCheck(view)
          ) : (
            renderWords(view)
          )
        ) : server && account ? (
          <>
            {pairedCard}
            <Button
              title={t("common.syncNow")}
              variant="secondary"
              onPress={handleSyncNow}
              loading={syncing}
              testID="sync-btn"
            />
            {synced && <FieldMessage>{t("colotaServer.syncStarted")}</FieldMessage>}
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
        ) : link ? (
          <>
            <Card>
              {renderAddress(t("colotaServer.confirm"), link.host, link.server)}
              {/^http:/i.test(link.server) && (
                <FieldMessage variant="warning">{t("connection.endpoint.privateHttp")}</FieldMessage>
              )}
            </Card>
            <Button title={t("colotaServer.pair")} onPress={handlePair} loading={pairing} testID="pair-btn" />
            <Button
              title={t("common.cancel")}
              variant="ghost"
              onPress={() => setLink(null)}
              disabled={pairing}
              testID="cancel-btn"
            />
          </>
        ) : (
          <>
            <Card>
              <TextField
                label={t("colotaServer.link")}
                value={draft}
                onChangeText={(text) => {
                  setDraft(text)
                  setDraftError(null)
                }}
                placeholder="colota://pair?…"
                autoCapitalize="none"
                autoCorrect={false}
                mono
                error={draftError ? t(draftError) : undefined}
                testID="link-input"
              />
            </Card>
            <Button
              title={t("colotaServer.continue")}
              onPress={handleContinue}
              disabled={draft.trim() === ""}
              testID="continue-btn"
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
  address: {
    paddingVertical: space.sm,
    gap: space.xxs
  },
  label: {
    fontSize: fontSizes.body,
    ...fonts.regular
  },
  words: {
    flexDirection: "row",
    flexWrap: "wrap",
    paddingVertical: space.sm,
    rowGap: space.sm
  },
  word: {
    width: "50%",
    flexDirection: "row",
    gap: space.sm
  },
  position: {
    minWidth: space.xl,
    textAlign: "right"
  }
})
