/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import React, { useRef, useState } from "react"
import { Button } from "../../index"
import ColotaServerService from "../../../services/ColotaServerService"
import { showAlert, showChoice, showConfirm } from "../../../services/modalService"
import { logger } from "../../../utils/logger"
import { useTranslation } from "../../../i18n/useTranslation"
import { t as translate } from "../../../i18n/t"

type Props = {
  /** Whether this phone holds the recovery words, which unpairing deletes. */
  hasWords: boolean
  onShowWords: () => void
  onUnpaired: () => Promise<void>
}

async function ask(hasWords: boolean): Promise<"words" | "unpair" | "cancel"> {
  const title = translate("colotaServer.unpair.title")
  if (!hasWords) {
    const confirmed = await showConfirm({
      title,
      message: translate("colotaServer.unpair.messageNoWords"),
      confirmText: translate("colotaServer.unpair"),
      destructive: true
    })
    return confirmed ? "unpair" : "cancel"
  }
  const choice = await showChoice({
    title,
    message: translate("colotaServer.unpair.message"),
    buttons: [
      { text: translate("colotaServer.words.show"), style: "secondary" },
      { text: translate("colotaServer.unpair"), style: "destructive" },
      { text: translate("common.cancel"), style: "secondary" }
    ]
  })
  return choice === 0 ? "words" : choice === 1 ? "unpair" : "cancel"
}

export function UnpairButton({ hasWords, onShowWords, onUnpaired }: Props) {
  const { t } = useTranslation()
  const [busy, setBusy] = useState(false)
  // A second tap before the re-render would open a second dialog.
  const busyRef = useRef(false)

  const handleUnpair = async () => {
    if (busyRef.current) return
    busyRef.current = true
    setBusy(true)
    try {
      const choice = await ask(hasWords)
      if (choice === "words") onShowWords()
      if (choice !== "unpair") return
      if (!(await ColotaServerService.unpair())) {
        showAlert(translate("colotaServer.unpair.done"), translate("colotaServer.unpair.unconfirmed"), "info")
      }
      await onUnpaired()
    } catch (err) {
      logger.error("[ColotaServer] Unpairing failed:", (err as { code?: string }).code)
      showAlert(translate("common.error"), translate("colotaServer.err.account"), "error")
    } finally {
      busyRef.current = false
      setBusy(false)
    }
  }

  return (
    <Button
      title={t("colotaServer.unpair")}
      variant="danger"
      onPress={handleUnpair}
      loading={busy}
      testID="unpair-btn"
    />
  )
}
