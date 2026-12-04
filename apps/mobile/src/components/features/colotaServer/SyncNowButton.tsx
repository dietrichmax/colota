/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import React, { useState } from "react"
import { Button, FieldMessage } from "../../index"
import NativeLocationService from "../../../services/NativeLocationService"
import { showAlert } from "../../../services/modalService"
import { logger } from "../../../utils/logger"
import { useTranslation } from "../../../i18n/useTranslation"
import { t as translate } from "../../../i18n/t"

export function SyncNowButton() {
  const { t } = useTranslation()
  const [syncing, setSyncing] = useState(false)
  const [synced, setSynced] = useState(false)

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

  return (
    <>
      <Button
        title={t("common.syncNow")}
        variant="secondary"
        onPress={handleSyncNow}
        loading={syncing}
        testID="sync-btn"
      />
      {synced && <FieldMessage>{t("colotaServer.syncStarted")}</FieldMessage>}
    </>
  )
}
