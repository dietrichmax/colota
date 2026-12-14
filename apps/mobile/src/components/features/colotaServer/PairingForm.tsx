/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import React, { useCallback, useEffect, useState } from "react"
import { Button, Card, FieldMessage, Intro, SectionTitle, TextField } from "../../index"
import { ServerAddress } from "./ServerAddress"
import ColotaServerService from "../../../services/ColotaServerService"
import NativeLocationService from "../../../services/NativeLocationService"
import { showAlert } from "../../../services/modalService"
import { logger } from "../../../utils/logger"
import { parsePairingLink, readPairing, type PairingLink } from "../../../utils/pairingLink"
import { useTranslation } from "../../../i18n/useTranslation"
import type { TranslationKey } from "../../../i18n/options"
import { t as translate } from "../../../i18n/t"
import type { RootStackParamList } from "../../../types/navigation"

/** What a failed pairing tells the user to do next, by the code `ColotaServerModule` rejects with. */
function pairingError(code: string | undefined, status: string): TranslationKey {
  if (code === "E_REFUSED") return status === "404" ? "colotaServer.err.used" : "colotaServer.err.refused"
  if (code === "E_RATE_LIMITED") return "colotaServer.err.rateLimited"
  if (code === "E_UNTRUSTED") return "colotaServer.err.untrusted"
  if (code === "E_RETRY") return "colotaServer.err.noAnswer"
  return "colotaServer.err.failed"
}

type Props = { params: RootStackParamList["Colota Server"]; onPaired: () => Promise<void> }

export function PairingForm({ params, onPaired }: Props) {
  const { t } = useTranslation()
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

  useEffect(() => {
    if (params) offer(readPairing(params.server, params.code))
  }, [params, offer])

  const handlePair = async () => {
    if (!link || pairing) return
    setPairing(true)
    try {
      await ColotaServerService.pair(link.server, link.code)
      setLink(null)
      await onPaired()
    } catch (err) {
      const { code, message } = err as { code?: string; message?: string }
      logger.error("[ColotaServer] Failed to pair:", code)
      showAlert(translate("common.error"), translate(pairingError(code, message ?? "")), "error")
    } finally {
      setPairing(false)
    }
  }

  if (link) {
    return (
      <>
        <Intro>{t("colotaServer.confirm")}</Intro>
        <SectionTitle>{t("common.server")}</SectionTitle>
        <Card>
          <ServerAddress host={link.host} address={link.server} />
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
    )
  }

  return (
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
        onPress={() => offer(parsePairingLink(draft))}
        disabled={draft.trim() === ""}
        testID="continue-btn"
      />
    </>
  )
}
