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
import { PasswordForm } from "../../ui/PasswordForm.tsx"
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
  const [every, setEvery] = useState(backups.every)
  const [weekday, setWeekday] = useState(backups.weekday)
  const [hour, setHour] = useState(backups.hour)
  const [kept, setKept] = useState(String(backups.kept))
  const count = Number(kept)
  const countFits = Number.isInteger(count) && count >= 1 && count <= MAX_KEPT

  function edit() {
    setEvery(backups.every)
    setWeekday(backups.weekday)
    setHour(backups.hour)
    setKept(String(backups.kept))
    setEditing(true)
  }

  async function save(password: string): Promise<string | null> {
    const off = every === "off"
    if (!off && !countFits) return `Keep 1 to ${MAX_KEPT} scheduled backups.`
    const schedule = { every, weekday, hour, kept: off ? backups.kept : count }
    const result = await withLoginKey(email, password, loginKey, (key) => saveSchedule(schedule, key))
    if (result.kind !== "ok") return passwordMessage(result, "Saving the schedule")
    setEditing(false)
    onSaved()
    return null
  }

  return (
    <div className="row backup-schedule">
      <div className="backup-schedule-line">
        <div>
          <p className="backup-schedule-title">{scheduleText(backups)}</p>
          <p className="backup-schedule-note">
            A backup holds everything needed to restore this server. Locations stay encrypted in it.
          </p>
        </div>
        {!editing && (
          <Button variant="plain" aria-label="Change the backup schedule" onClick={edit}>
            Change
          </Button>
        )}
      </div>
      {editing && (
        <div className="backup-schedule-form">
          <div className="fields">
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
              <>
                <Choice
                  label={`Time in ${backups.timeZone}`}
                  value={hour}
                  options={HOURS}
                  onChange={(value) => setHour(Number(value))}
                />
                <TextField
                  label="Scheduled backups kept"
                  type="number"
                  min={1}
                  max={MAX_KEPT}
                  value={kept}
                  hint={countFits ? `Reaching back ${spanText({ every, kept: count })}` : undefined}
                  onChange={(event) => setKept(event.target.value)}
                />
              </>
            )}
          </div>
          <p className="field-hint">
            {every === "off"
              ? "The scheduled backups made so far stay. Enter your password to save."
              : "Older scheduled backups go when a new one is made, while those made by hand or before a restore stay. Enter your password to save."}
          </p>
          <PasswordForm email={email} submit="Save" busy="Saving…" onSubmit={save} onCancel={() => setEditing(false)} />
        </div>
      )}
    </div>
  )
}

type ChoiceProps = {
  label: string
  value: string | number
  options: readonly (readonly [string | number, string])[]
  onChange: (value: string) => void
}

function Choice({ label, value, options, onChange }: ChoiceProps) {
  const id = useId()
  return (
    <div className="field">
      <label className="field-label" htmlFor={id}>
        {label}
      </label>
      <select id={id} className="field-input" value={value} onChange={(event) => onChange(event.target.value)}>
        {options.map(([option, text]) => (
          <option key={option} value={option}>
            {text}
          </option>
        ))}
      </select>
    </div>
  )
}
