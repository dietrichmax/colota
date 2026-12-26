/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { useRef } from "react"
import { exportFile, saveFile } from "../../../history/exportFile.ts"
import type { ExportFormat } from "../../../history/exportText.ts"
import { type DateRange, kindOf, unitOf } from "../../../history/range.ts"
import type { TrackPoint } from "../../../history/timeline.ts"
import type { Trip } from "../../../../../../../packages/shared/src/trips.ts"
import { useMediaQuery } from "../../../hooks/useMediaQuery.ts"
import { Button } from "../../ui/Button.tsx"
import { IconButton } from "../../ui/IconButton.tsx"
import { rangeText } from "../../../utils/dates.ts"
import { distance } from "./entryText.ts"
import { FormatDialog } from "./FormatDialog.tsx"
import { UploadIcon } from "../../ui/icons.tsx"

/** `alone` saves the one trip of a trip's page, named after it. */
type Props = { trips: Trip<TrackPoint>[]; range: DateRange; today: string; alone?: boolean }

/**
 * Export beside the dates: a dialog of the app's formats, each saving the shown trips as a file. A year shows thinned
 * points, so it points to the history export instead.
 */
export function ExportButton({ trips, range, today, alone = false }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const wide = useMediaQuery("(min-width: 701px)")
  const year = unitOf(range) === "year"
  const meters = trips.reduce((sum, trip) => sum + trip.distance, 0)

  const trigger = { disabled: year || trips.length === 0, onClick: () => dialog.current!.showModal() }

  function save(format: ExportFormat) {
    const file = exportFile(format, trips, range, alone)
    saveFile(new Blob([file.text], { type: file.type }), file.name)
  }

  return (
    <>
      <span
        title={
          year ? "A year shows fewer points. Export your whole history under Settings › Export & import." : "Export"
        }
      >
        {alone && wide ? (
          <Button variant="plain" {...trigger}>
            <UploadIcon />
            Export
          </Button>
        ) : (
          <IconButton label="Export" {...trigger}>
            <UploadIcon />
          </IconButton>
        )}
      </span>
      <FormatDialog
        ref={dialog}
        title={alone ? "Export trip" : `Export ${kindOf(range)}`}
        subtitle={`${rangeText(range, today)} · ${trips.length === 1 ? "1 trip" : `${trips.length} trips`} · ${distance(meters)}`}
        onPick={save}
      />
    </>
  )
}
