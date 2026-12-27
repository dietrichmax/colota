/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { type ReactNode, useCallback, useState } from "react"
import { emptyTrash, readTrash, restoreTrash } from "../api.ts"
import { Button } from "../components/ui/Button.tsx"
import { openTrash } from "../history/trash.ts"
import { trashRows, type TrashRow } from "../components/features/history/trashText.ts"
import { today } from "../utils/dates.ts"
import { ErrorMessage } from "../components/ui/ErrorMessage.tsx"
import { CalendarIcon, ClockIcon, LockIcon, PointIcon, TripIcon } from "../components/ui/icons.tsx"
import { ListRow } from "../components/ui/ListRow.tsx"
import { PasswordForm } from "../components/ui/PasswordForm.tsx"
import { Row, Rows } from "../components/ui/Rows.tsx"
import { passwordMessage } from "../utils/passwordMessage.ts"
import { loginKey } from "../password/index.ts"
import { withLoginKey } from "../utils/signIn.ts"
import { useLoad } from "../hooks/useLoad.ts"

const ICONS: Record<NonNullable<TrashRow["kind"]>, ReactNode> = {
  days: <CalendarIcon />,
  trip: <TripIcon />,
  point: <PointIcon />,
  span: <ClockIcon />
}

type Props = {
  email: string
  /** Null while the history is locked. */
  recoveryKey: Uint8Array | null
  onUnlock: () => void
}

export function TrashTab({ email, recoveryKey, onUnlock }: Props) {
  const read = useCallback(async () => {
    const stored = await readTrash()
    return { stored, entries: recoveryKey && (await openTrash(recoveryKey, stored)) }
  }, [recoveryKey])
  const { data, failed, reload } = useLoad(read)
  const [emptying, setEmptying] = useState(false)
  const [restoreFailed, setRestoreFailed] = useState(false)

  async function restore(ids: string[]) {
    setRestoreFailed(false)
    const restored = await Promise.all(ids.map(restoreTrash))
    if (restored.includes(false)) setRestoreFailed(true)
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
    return <ErrorMessage onRetry={reload}>Loading the trash didn't work.</ErrorMessage>
  }
  if (!data) return null
  // Null at once after Lock, before the trash is read again.
  const entries = recoveryKey && data.entries
  const locked = data.stored.length > 0 && !entries
  const now = Date.now()
  const rows = trashRows(entries ?? [], now, today())

  return (
    <>
      {restoreFailed && <ErrorMessage>Restoring didn't work.</ErrorMessage>}
      <Rows
        label="Trash"
        titled
        action={
          data.stored.some(({ purgeAt }) => Date.parse(purgeAt) > now) &&
          !emptying && (
            <Button variant="plain" onClick={() => setEmptying(true)}>
              Empty trash
            </Button>
          )
        }
        footer="Items in the trash are hidden on every device and in exports, but not in files you already saved. After 30 days, or once you empty the trash, your phone deletes them for good."
      >
        {emptying && (
          <div className="row stacked">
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
        {data.stored.length === 0 && <Row label="Nothing in the trash." />}
        {locked && (
          <Row label={data.stored.length === 1 ? "1 item" : `${data.stored.length.toLocaleString()} items`}>
            <Button variant="plain" onClick={onUnlock}>
              Unlock to see them
            </Button>
          </Row>
        )}
        {rows.map(({ ids, kind, title, status, due }) => (
          <ListRow
            key={ids[0]}
            icon={kind ? ICONS[kind] : <LockIcon />}
            title={title}
            status={status}
            actions={
              !due && (
                <Button variant="plain" aria-label={`Restore ${title}`} onClick={() => restore(ids)}>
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
