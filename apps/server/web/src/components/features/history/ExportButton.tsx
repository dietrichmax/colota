/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { type RefObject, useRef } from "react"
import { exportFile, saveFile, yearNote } from "../../../history/exportFile.ts"
import type { ExportFormat } from "../../../history/exportText.ts"
import { type DateRange, kindOf } from "../../../history/range.ts"
import type { TrackPoint } from "../../../history/timeline.ts"
import type { Trip } from "../../../../../../../packages/shared/src/trips.ts"
import { useMediaQuery } from "../../../hooks/useMediaQuery.ts"
import { Button } from "../../ui/Button.tsx"
import { IconButton } from "../../ui/IconButton.tsx"
import { rangeText } from "../../../utils/dates.ts"
import { distance, tripsText } from "./entryText.ts"
import { FormatDialog } from "./FormatDialog.tsx"
import { UploadIcon } from "../../ui/icons.tsx"

/** `alone` saves the one trip of a trip's page, named after it. */
type Props = { trips: Trip<TrackPoint>[]; range: DateRange; today: string; alone?: boolean }

/** The app's formats, each saving the shown trips as a file. */
export function ExportDialog({
  ref,
  trips,
  range,
  today,
  alone = false
}: Props & { ref: RefObject<HTMLDialogElement | null> }) {
  const meters = trips.reduce((sum, trip) => sum + trip.distance, 0)

  function save(format: ExportFormat) {
    const file = exportFile(format, trips, range, alone)
    saveFile(new Blob([file.text], { type: file.type }), file.name)
  }

  return (
    <FormatDialog
      ref={ref}
      title={alone ? "Export trip" : `Export ${kindOf(range)}`}
      subtitle={`${rangeText(range, today)} · ${tripsText(trips.length)} · ${distance(meters)}`}
      onPick={save}
    />
  )
}

/** Export beside the dates. A year shows thinned points, so it points to the history export instead. */
export function ExportButton(props: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const wide = useMediaQuery("(min-width: 701px)")
  const note = yearNote(props.range)
  const trigger = { disabled: Boolean(note) || !props.trips.length, onClick: () => dialog.current!.showModal() }

  return (
    <>
      <span title={note ?? "Export"}>
        {props.alone && wide ? (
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
      <ExportDialog ref={dialog} {...props} />
    </>
  )
}
