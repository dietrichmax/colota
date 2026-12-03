/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import React, { useCallback, useEffect, useState } from "react"
import { ActivityIndicator, ScrollView, StyleSheet, Text, View } from "react-native"
import { useFocusEffect } from "@react-navigation/native"
import { useTheme } from "../hooks/useTheme"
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

export function ColotaServerScreen({ route }: RootScreenProps<"Colota Server">) {
  const { colors } = useTheme()
  const { t } = useTranslation()
  // undefined until the first read lands, so the screen never offers pairing to a paired phone.
  const [server, setServer] = useState<string | null | undefined>(undefined)
  const [draft, setDraft] = useState("")
  const [draftError, setDraftError] = useState<TranslationKey | null>(null)
  const [link, setLink] = useState<PairingLink | null>(null)
  const [pairing, setPairing] = useState(false)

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
      setServer(await ColotaServerService.getServer())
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

  return (
    <Container>
      <ScrollView contentContainerStyle={styles.content}>
        {server ? (
          <Card>{renderAddress(t("colotaServer.paired"), setupEndpointHost(server) ?? server, server)}</Card>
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
  }
})
