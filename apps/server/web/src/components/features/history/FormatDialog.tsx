/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { RefObject } from "react"
import { EXPORT_FORMATS } from "../../../history/exportFile.ts"
import type { ExportFormat } from "../../../history/exportText.ts"
import { Button } from "../../ui/Button.tsx"
import { Dialog } from "../../ui/Dialog.tsx"
import { UploadIcon } from "../../ui/icons.tsx"
import "./FormatDialog.css"

type Props = {
  ref: RefObject<HTMLDialogElement | null>
  title: string
  subtitle: string
  /** The dialog closes first. */
  onPick: (format: ExportFormat) => void
}

/** The app's export formats with what each is for, as the app's export dialog lists them. */
export function FormatDialog({ ref, title, subtitle, onPick }: Props) {
  const close = () => ref.current!.close()
  return (
    <Dialog ref={ref} title={title} subtitle={subtitle}>
      <ul className="export-formats">
        {EXPORT_FORMATS.map(({ format, label, description }) => (
          <li key={format}>
            <button
              type="button"
              className="pressable"
              onClick={() => {
                close()
                onPick(format)
              }}
            >
              <span className="export-format-text">
                <span>{label}</span>
                <span>{description}</span>
              </span>
              <UploadIcon />
            </button>
          </li>
        ))}
      </ul>
      <div className="actions">
        <Button variant="plain" onClick={close}>
          Cancel
        </Button>
      </div>
    </Dialog>
  )
}
