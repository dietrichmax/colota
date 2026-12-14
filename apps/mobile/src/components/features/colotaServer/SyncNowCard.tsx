/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import React, { useEffect, useState } from "react"
import { DeviceEventEmitter } from "react-native"
import { Clock, CloudUpload } from "lucide-react-native"
import { Card, Divider, FieldMessage, ListItem } from "../../index"
import { useTheme } from "../../../hooks/useTheme"
import NativeLocationService from "../../../services/NativeLocationService"
import { showAlert } from "../../../services/modalService"
import { syncTint, type SyncStatusLine } from "../../../utils/colotaSyncStatus"
import { logger } from "../../../utils/logger"
import { useTranslation } from "../../../i18n/useTranslation"
import { t as translate } from "../../../i18n/t"

type Props = {
  /** The server the phone syncs to, above Sync now in the same card. */
  children: React.ReactNode
  /** How sync stands, null until it is read. */
  status: SyncStatusLine | null
}

/** The server card of a phone that records the account: Sync now with how sync stands, and its result under the card. */
export function SyncNowCard({ children, status }: Props) {
  const { colors } = useTheme()
  const { t } = useTranslation()
  const [synced, setSynced] = useState(false)

  useEffect(() => {
    const sub = DeviceEventEmitter.addListener("onColotaSync", () => setSynced(false))
    return () => sub.remove()
  }, [])

  const handleSyncNow = async () => {
    try {
      await NativeLocationService.manualFlush()
      setSynced(true)
    } catch (err) {
      logger.error("[ColotaServer] Sync now failed:", err)
      setSynced(false)
      showAlert(translate("common.error"), translate("colotaServer.err.sync"), "error")
    }
  }

  return (
    <>
      <Card rows>
        {children}
        <Divider tight />
        <ListItem
          testID="sync-now-row"
          icon={Clock}
          iconColor={syncTint(status?.tone, colors)}
          trailingIcon={CloudUpload}
          label={t("common.syncNow")}
          sub={status?.text}
          subLines={2}
          accessibilityHint={t("colotaServer.syncNow.hint")}
          onPress={handleSyncNow}
        />
      </Card>
      {synced && <FieldMessage>{t("colotaServer.syncStarted")}</FieldMessage>}
    </>
  )
}
