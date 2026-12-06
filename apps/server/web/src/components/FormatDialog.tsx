/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { type RefObject, useId } from "react"
import { EXPORT_FORMATS } from "../history/exportFile.ts"
import type { ExportFormat } from "../history/exportText.ts"
import { Button } from "./Button.tsx"
import { UploadIcon } from "./icons.tsx"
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
  const titleId = useId()
  const close = () => ref.current!.close()
  return (
    <dialog
      ref={ref}
      className="export-dialog floating"
      aria-labelledby={titleId}
      onClick={(event) => event.target === ref.current && close()}
    >
      <div className="export-body">
        <div>
          <h2 id={titleId}>{title}</h2>
          <p className="export-subtitle">{subtitle}</p>
        </div>
        <ul className="export-formats">
          {EXPORT_FORMATS.map(({ format, label, description }) => (
            <li key={format}>
              <button
                type="button"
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
      </div>
    </dialog>
  )
}
