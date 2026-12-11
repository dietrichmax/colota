/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import React, { useCallback, useRef, useState } from "react"
import { Share, StyleSheet, Text } from "react-native"
import { useFocusEffect } from "@react-navigation/native"
import { Share2, X } from "lucide-react-native"
import { Button, Card, FieldMessage, IconButton, ListItem, SectionTitle } from "../../index"
import { useTheme } from "../../../hooks/useTheme"
import { useTimeout } from "../../../hooks/useTimeout"
import { useTracking } from "../../../contexts/TrackingProvider"
import { fontSizes, fonts } from "../../../styles/typography"
import { space } from "../../../constants"
import { useTranslation } from "../../../i18n/useTranslation"
import { t as translate } from "../../../i18n/t"
import type { TranslationKey } from "../../../i18n/options"
import ColotaServerService, { type LiveHours, type LiveLink } from "../../../services/ColotaServerService"
import { showAlert, showChoice, showConfirm } from "../../../services/modalService"
import { formatWhen } from "../../../utils/geo"
import { logger } from "../../../utils/logger"
import { accountError } from "./accountErrors"

const HOURS: LiveHours[] = [1, 8, 24]

// The server runs three links per user at once, counting the links of the user's other phones.
function createError(code: string | undefined, message: string | undefined): TranslationKey | null {
  return code === "E_REFUSED" && message === "409" ? "colotaServer.live.full" : accountError(code)
}

/** Shares this phone's location through a link for a while, starting tracking if it is off, and lists the links. */
export function LiveLinksCard() {
  const { colors } = useTheme()
  const { t } = useTranslation()
  const { tracking, startTracking, settings } = useTracking()
  const [links, setLinks] = useState<LiveLink[]>([])
  const [busy, setBusy] = useState(false)
  // A second tap before the re-render would otherwise open a second dialog.
  const busyRef = useRef(false)
  const expiry = useTimeout()

  const read = useCallback(async () => {
    try {
      const running = await ColotaServerService.getLiveLinks()
      setLinks(running)
      // Read again when the first link runs out, so its row doesn't outlive it.
      if (running.length > 0) {
        const first = Math.min(...running.map((link) => link.endsAt))
        expiry.set(read, Math.max(0, first * 1000 - Date.now()) + 1000)
      }
    } catch (err) {
      logger.error("[ColotaServer] Failed to read the live links:", err)
    }
  }, [expiry])

  useFocusEffect(
    useCallback(() => {
      read()
    }, [read])
  )

  const share = (url: string) =>
    Share.share({ message: url }).catch((err) => logger.error("[ColotaServer] Sharing the link failed:", err))

  const handleShare = async () => {
    if (busyRef.current) return
    busyRef.current = true
    setBusy(true)
    try {
      const choice = await showChoice({
        title: translate("colotaServer.live.choose"),
        message: translate("colotaServer.live.choose.message"),
        variant: "info",
        buttons: [
          ...HOURS.map((hours) => ({ text: translate(`colotaServer.live.for${hours}h`), style: "secondary" as const })),
          { text: translate("common.cancel"), style: "secondary" }
        ]
      })
      const hours = HOURS[choice]
      if (hours === undefined) return
      let link: LiveLink
      try {
        link = await ColotaServerService.createLiveLink(hours)
      } catch (err) {
        const { code, message } = err as { code?: string; message?: string }
        logger.error("[ColotaServer] Creating a live link failed:", code)
        const key = createError(code, message)
        if (key) showAlert(translate("common.error"), translate(key), "error")
        return
      }
      await read()
      // A link shows only what the phone records.
      if (!tracking) await startTracking().catch((err) => logger.error("[ColotaServer] Start failed:", err))
      await share(link.url)
    } finally {
      busyRef.current = false
      setBusy(false)
    }
  }

  const handleEnd = async (id: string) => {
    const confirmed = await showConfirm({
      title: translate("colotaServer.live.end.title"),
      message: translate("colotaServer.live.end.message"),
      confirmText: translate("colotaServer.live.end"),
      destructive: true
    })
    if (!confirmed) return
    try {
      await ColotaServerService.endLiveLink(id)
    } catch (err) {
      logger.error("[ColotaServer] Ending a live link failed:", err)
      showAlert(translate("common.error"), translate("colotaServer.err.account"), "error")
    }
    await read()
  }

  const offline = settings.isOfflineMode

  return (
    <>
      <SectionTitle>{t("colotaServer.live")}</SectionTitle>
      <Card rows={links.length > 0}>
        {links.length === 0 ? (
          <Text style={[styles.body, { color: colors.textSecondary }]}>{t("colotaServer.live.hint")}</Text>
        ) : (
          links.map((link) => (
            <ListItem
              key={link.id}
              icon={Share2}
              label={t("colotaServer.live.until", { time: formatWhen(link.endsAt) })}
              sub={t("colotaServer.live.started", { time: formatWhen(link.createdAt) })}
              accessibilityHint={t("colotaServer.live.shareAgain")}
              onPress={() => share(link.url)}
              testID={`live-${link.id}`}
              trailing={
                <IconButton
                  icon={X}
                  accessibilityLabel={t("colotaServer.live.end")}
                  onPress={() => handleEnd(link.id)}
                  testID={`end-live-${link.id}`}
                />
              }
            />
          ))
        )}
      </Card>
      <Button
        title={t("colotaServer.live.share")}
        variant="secondary"
        onPress={handleShare}
        disabled={offline}
        loading={busy}
        testID="share-live-btn"
      />
      {offline && <FieldMessage>{t("colotaServer.live.offline")}</FieldMessage>}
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
