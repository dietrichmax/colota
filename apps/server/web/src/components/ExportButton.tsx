/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { useId, useRef } from "react"
import { EXPORT_FORMATS, exportFile } from "../history/exportFile.ts"
import { type DateRange, kindOf } from "../history/range.ts"
import type { TrackPoint } from "../history/timeline.ts"
import type { ExportFormat } from "../history/tripExport.ts"
import type { Trip } from "../../../../../packages/shared/src/trips.ts"
import { Button } from "./Button.tsx"
import { rangeText } from "./dates.ts"
import { distance } from "./entryText.ts"
import { UploadIcon } from "./icons.tsx"
import "./ExportButton.css"

type Props = { trips: Trip<TrackPoint>[]; range: DateRange; today: string }

/** Export beside the dates: a dialog of the app's formats, each saving the shown trips as a file. */
export function ExportButton({ trips, range, today }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const title = useId()
  const close = () => dialog.current!.close()
  const meters = trips.reduce((sum, trip) => sum + trip.distance, 0)

  function save(format: ExportFormat) {
    const file = exportFile(format, trips, range)
    const url = URL.createObjectURL(new Blob([file.text], { type: file.type }))
    const link = document.createElement("a")
    link.href = url
    link.download = file.name
    link.click()
    // Firefox can drop a download whose address is revoked at once.
    setTimeout(() => URL.revokeObjectURL(url), 1000)
    close()
  }

  return (
    <>
      <span className="export-trigger">
        <Button variant="plain" disabled={trips.length === 0} onClick={() => dialog.current!.showModal()}>
          <UploadIcon />
          <span className="export-label">Export</span>
        </Button>
      </span>
      <dialog
        ref={dialog}
        className="export-dialog floating"
        aria-labelledby={title}
        onClick={(event) => event.target === dialog.current && close()}
      >
        <div className="export-body">
          <div>
            <h2 id={title}>Export {kindOf(range)}</h2>
            <p className="export-subtitle">
              {rangeText(range, today)} · {trips.length === 1 ? "1 trip" : `${trips.length} trips`} · {distance(meters)}
            </p>
          </div>
          <ul className="export-formats">
            {EXPORT_FORMATS.map(({ format, label, description }) => (
              <li key={format}>
                <button type="button" onClick={() => save(format)}>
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
    </>
  )
}
