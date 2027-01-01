/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { type FormEvent, useLayoutEffect, useRef, useState } from "react"
import { type Backups, type BackupSchedule as Schedule, saveSchedule } from "../../../api/backups.ts"
import { refusedMessage } from "../../../utils/refusedMessage.ts"
import { Button } from "../../ui/Button.tsx"
import { Dialog } from "../../ui/Dialog.tsx"
import { ErrorMessage } from "../../ui/ErrorMessage.tsx"
import { Row } from "../../ui/Rows.tsx"
import { SelectField } from "../../ui/SelectField.tsx"
import { TextField } from "../../ui/TextField.tsx"
import { hourText, scheduleText, spanText, WEEKDAYS } from "./backupText.ts"
import "./BackupSchedule.css"

const EVERY: [Schedule["every"], string][] = [
  ["day", "Every day"],
  ["week", "Every week"],
  ["off", "Off"]
]
const DAYS = [1, 2, 3, 4, 5, 6, 0].map((day) => [day, WEEKDAYS[day]] as const)
const HOURS = Array.from({ length: 24 }, (_, hour) => [hour, hourText(hour)] as const)
const MAX_KEPT = 365

type Props = { backups: Backups; onSaved: () => void }

/** When the scheduled backup runs and how many stay, with Change for both. */
export function BackupSchedule({ backups, onSaved }: Props) {
  const [editing, setEditing] = useState(false)
  const { label, value } = scheduleText(backups, Intl.DateTimeFormat().resolvedOptions().timeZone)
  return (
    <Row label={label}>
      <span className="row-value">{value}</span>
      <Button variant="plain" aria-label="Change the backup schedule" onClick={() => setEditing(true)}>
        Change
      </Button>
      {editing && <ScheduleDialog backups={backups} onSaved={onSaved} onClose={() => setEditing(false)} />}
    </Row>
  )
}

function ScheduleDialog({ backups, onSaved, onClose }: Props & { onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [every, setEvery] = useState(backups.every)
  const [weekday, setWeekday] = useState(backups.weekday)
  const [hour, setHour] = useState(backups.hour)
  const [kept, setKept] = useState(String(backups.kept))
  const count = Number(kept)
  const countFits = Number.isInteger(count) && count >= 1 && count <= MAX_KEPT

  useLayoutEffect(() => ref.current?.showModal(), [])

  async function save(event: FormEvent) {
    event.preventDefault()
    setSaving(true)
    setError(null)
    const result = await saveSchedule({ every, weekday, hour, kept: every === "off" ? backups.kept : count })
    if (result.kind === "ok") {
      onSaved()
      ref.current?.close()
      return
    }
    setError(refusedMessage(result, "Saving the schedule"))
    setSaving(false)
  }

  return (
    <Dialog
      ref={ref}
      title="Backup schedule"
      subtitle={every === "off" ? "The scheduled backups made so far stay." : undefined}
      busy={saving}
      onClose={onClose}
    >
      <form className="form-stack" onSubmit={save}>
        <SelectField
          label="How often"
          value={every}
          options={EVERY}
          onChange={(value) => setEvery(value as Schedule["every"])}
        />
        {every === "week" && (
          <SelectField label="Day" value={weekday} options={DAYS} onChange={(value) => setWeekday(Number(value))} />
        )}
        {every !== "off" && (
          <div className="backup-schedule-pair">
            <SelectField
              label="Time"
              value={hour}
              options={HOURS}
              hint={backups.timeZone}
              onChange={(value) => setHour(Number(value))}
            />
            <TextField
              label="Kept"
              type="number"
              required
              min={1}
              max={MAX_KEPT}
              value={kept}
              hint={`${countFits ? `Reaching back ${spanText({ every, kept: count })}. ` : ""}Older scheduled ones are deleted.`}
              onChange={(event) => setKept(event.target.value)}
            />
          </div>
        )}
        {error && <ErrorMessage>{error}</ErrorMessage>}
        <div className="actions">
          <Button variant="plain" onClick={() => ref.current?.close()} disabled={saving}>
            Cancel
          </Button>
          <Button type="submit" disabled={saving}>
            {saving ? "Saving…" : "Save"}
          </Button>
        </div>
      </form>
    </Dialog>
  )
}
