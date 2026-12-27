/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { useId, useState } from "react"
import { type Backups, type BackupSchedule as Schedule, saveSchedule } from "../../../api.ts"
import { loginKey } from "../../../password/index.ts"
import { passwordMessage } from "../../../utils/passwordMessage.ts"
import { withLoginKey } from "../../../utils/signIn.ts"
import { Button } from "../../ui/Button.tsx"
import { PasswordDialog } from "../../ui/PasswordDialog.tsx"
import { Row } from "../../ui/Rows.tsx"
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

type Props = { email: string; backups: Backups; onSaved: () => void }

/** When the scheduled backup runs and how many stay, with Change for both behind the password. */
export function BackupSchedule({ email, backups, onSaved }: Props) {
  const [editing, setEditing] = useState(false)
  const { label, value } = scheduleText(backups, Intl.DateTimeFormat().resolvedOptions().timeZone)
  return (
    <Row label={label}>
      <span className="row-value">{value}</span>
      <Button variant="plain" aria-label="Change the backup schedule" onClick={() => setEditing(true)}>
        Change
      </Button>
      {editing && (
        <ScheduleDialog email={email} backups={backups} onSaved={onSaved} onClose={() => setEditing(false)} />
      )}
    </Row>
  )
}

function ScheduleDialog({ email, backups, onSaved, onClose }: Props & { onClose: () => void }) {
  const [every, setEvery] = useState(backups.every)
  const [weekday, setWeekday] = useState(backups.weekday)
  const [hour, setHour] = useState(backups.hour)
  const [kept, setKept] = useState(String(backups.kept))
  const count = Number(kept)
  const countFits = Number.isInteger(count) && count >= 1 && count <= MAX_KEPT

  async function save(password: string): Promise<string | null> {
    const schedule = { every, weekday, hour, kept: every === "off" ? backups.kept : count }
    const result = await withLoginKey(email, password, loginKey, (key) => saveSchedule(schedule, key))
    if (result.kind !== "ok") return passwordMessage(result, "Saving the schedule")
    onSaved()
    return null
  }

  return (
    <PasswordDialog
      title="Backup schedule"
      text={every === "off" ? "The scheduled backups made so far stay." : undefined}
      email={email}
      submit="Save"
      busy="Saving…"
      onSubmit={save}
      onClose={onClose}
    >
      <Choice
        label="How often"
        value={every}
        options={EVERY}
        onChange={(value) => setEvery(value as Schedule["every"])}
      />
      {every === "week" && (
        <Choice label="Day" value={weekday} options={DAYS} onChange={(value) => setWeekday(Number(value))} />
      )}
      {every !== "off" && (
        <div className="backup-schedule-pair">
          <Choice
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
    </PasswordDialog>
  )
}

type ChoiceProps = {
  label: string
  value: string | number
  options: readonly (readonly [string | number, string])[]
  hint?: string
  onChange: (value: string) => void
}

function Choice({ label, value, options, hint, onChange }: ChoiceProps) {
  const id = useId()
  return (
    <div className="field">
      <label className="field-label" htmlFor={id}>
        {label}
      </label>
      <select
        id={id}
        className="field-input"
        aria-describedby={hint && `${id}-hint`}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      >
        {options.map(([option, text]) => (
          <option key={option} value={option}>
            {text}
          </option>
        ))}
      </select>
      {hint && (
        <span id={`${id}-hint`} className="field-hint">
          {hint}
        </span>
      )}
    </div>
  )
}
