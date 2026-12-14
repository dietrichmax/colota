/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import React from "react"
import { Upload } from "lucide-react-native"
import { EXPORT_FORMAT_KEYS, EXPORT_FORMATS, type ExportFormat } from "../../utils/exportConverters"
import { ChoiceDialog } from "./ChoiceDialog"
import { t } from "../../i18n/t"

type ExportFormatDialogProps = {
  visible: boolean
  title: string
  message: string
  onSelect: (format: ExportFormat) => void
  onRequestClose: () => void
}

export function ExportFormatDialog({ visible, title, message, onSelect, onRequestClose }: ExportFormatDialogProps) {
  return (
    <ChoiceDialog
      visible={visible}
      title={title}
      message={message}
      options={EXPORT_FORMAT_KEYS.map((key) => ({
        key,
        label: EXPORT_FORMATS[key].label,
        sub: t(EXPORT_FORMATS[key].descriptionKey),
        testID: `export-${key}`
      }))}
      trailingIcon={Upload}
      cancelTestID="export-cancel"
      onSelect={onSelect}
      onRequestClose={onRequestClose}
    />
  )
}
