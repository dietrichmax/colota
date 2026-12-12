/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { useState } from "react"
import { emptyTrash, readTrash, restoreTrash, type TrashEntry } from "../api.ts"
import { Button } from "../components/ui/Button.tsx"
import { dayOf, rangeText, today } from "../utils/dates.ts"
import { ErrorMessage } from "../components/ui/ErrorMessage.tsx"
import { TrashIcon } from "../components/ui/icons.tsx"
import { ListRow } from "../components/ui/ListRow.tsx"
import { PasswordForm } from "../components/ui/PasswordForm.tsx"
import { Row, Rows } from "../components/ui/Rows.tsx"
import { passwordMessage } from "../utils/passwordMessage.ts"
import { loginKey } from "../password/index.ts"
import { withLoginKey } from "../utils/signIn.ts"
import { useLoad } from "../hooks/useLoad.ts"
import "./TrashTab.css"

const pointsText = (points: number) => (points === 1 ? "1 point" : `${points.toLocaleString()} points`)

function statusOf(entry: TrashEntry, now: number) {
  const due = Date.parse(entry.purgeAt) <= now
  return `${pointsText(entry.points)} · ${due ? "Waiting for your phone to delete them" : `Deleted for good on ${dayOf(entry.purgeAt)}`}`
}

export function TrashTab({ email }: { email: string }) {
  const { data, failed, reload } = useLoad(readTrash)
  const [emptying, setEmptying] = useState(false)
  const [restoreFailed, setRestoreFailed] = useState(false)

  async function restore(id: string) {
    setRestoreFailed(false)
    if (!(await restoreTrash(id))) setRestoreFailed(true)
    reload()
  }

  async function empty(password: string): Promise<string | null> {
    const result = await withLoginKey(email, password, loginKey, emptyTrash)
    if (result.kind !== "ok") return passwordMessage(result, "Emptying the trash")
    setEmptying(false)
    reload()
    return null
  }

  if (failed) {
    return (
      <ErrorMessage>
        Loading the trash didn't work.{" "}
        <Button variant="plain" onClick={reload}>
          Try again
        </Button>
      </ErrorMessage>
    )
  }
  if (!data) return null
  const now = Date.now()
  const restorable = data.some((entry) => Date.parse(entry.purgeAt) > now)

  return (
    <>
      {restoreFailed && <ErrorMessage>Restoring didn't work. Try again.</ErrorMessage>}
      <Rows
        label="Trash"
        titled
        action={
          restorable &&
          !emptying && (
            <Button variant="plain" onClick={() => setEmptying(true)}>
              Empty trash
            </Button>
          )
        }
        footer="Days in the trash are hidden on every device and in exports, but not in files you already saved. After 30 days, or once you empty the trash, your phone deletes them for good."
      >
        {emptying && (
          <div className="row trash-empty">
            <p className="card-text">
              Emptying can't be undone: your phone then deletes these points for good. Enter your password to empty the
              trash.
            </p>
            <PasswordForm
              email={email}
              submit="Empty trash"
              busy="Emptying…"
              onSubmit={empty}
              onCancel={() => setEmptying(false)}
              danger
            />
          </div>
        )}
        {data.length === 0 && <Row label="Nothing in the trash." />}
        {data.map((entry) => (
          <ListRow
            key={entry.id}
            icon={<TrashIcon />}
            title={rangeText(entry, today())}
            status={statusOf(entry, now)}
            actions={
              Date.parse(entry.purgeAt) > now && (
                <Button
                  variant="plain"
                  aria-label={`Restore ${rangeText(entry, today())}`}
                  onClick={() => restore(entry.id)}
                >
                  Restore
                </Button>
              )
            }
          />
        ))}
      </Rows>
    </>
  )
}
