/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { useCallback, useState } from "react"
import { emptyTrash, restoreTrash, type StoredTrash } from "../api/history.ts"
import { entriesText, trashRows } from "../components/features/history/trashText.ts"
import { focusTitle, type SectionHead } from "../components/features/settings/SettingsHead.tsx"
import { Button } from "../components/ui/Button.tsx"
import { ErrorMessage } from "../components/ui/ErrorMessage.tsx"
import { ListRow } from "../components/ui/ListRow.tsx"
import { PasswordDialog } from "../components/ui/PasswordDialog.tsx"
import { Row, Rows } from "../components/ui/Rows.tsx"
import { openTrash } from "../history/trash.ts"
import { type Load, useFresh, useLoad } from "../hooks/useLoad.ts"
import { loginKey } from "../password/index.ts"
import { today } from "../utils/dates.ts"
import { passwordMessage } from "../utils/passwordMessage.ts"
import { withLoginKey } from "../utils/signIn.ts"

type Props = {
  email: string
  head: SectionHead
  trash: Load<StoredTrash[]>
  /** Null while the history is locked. */
  recoveryKey: Uint8Array | null
  onUnlock: () => void
}

export function TrashTab({ email, head, trash, recoveryKey, onUnlock }: Props) {
  const { data: stored, reload } = trash
  const open = useCallback(
    () => (recoveryKey && stored ? openTrash(recoveryKey, stored) : Promise.resolve(null)),
    [recoveryKey, stored]
  )
  const opened = useLoad(open)
  const [emptying, setEmptying] = useState(false)
  const [restoreFailed, setRestoreFailed] = useState(false)
  useFresh(trash)

  async function restore(ids: string[]) {
    setRestoreFailed(false)
    const restored = await Promise.all(ids.map(restoreTrash))
    if (restored.includes(false)) setRestoreFailed(true)
    reload()
  }

  async function empty(password: string): Promise<string | null> {
    const result = await withLoginKey(email, password, loginKey, emptyTrash)
    if (result.kind !== "ok") return passwordMessage(result, "Emptying the trash")
    reload()
    focusTitle()
    return null
  }

  const now = Date.now()
  const failed = trash.failed || opened.failed
  // Nothing at once after Lock, before the read that follows it.
  const rows = trashRows((recoveryKey && opened.data) || [], now, today())

  return (
    <>
      {head({
        action: stored?.some(({ purgeAt }) => Date.parse(purgeAt) > now) && (
          <Button variant="plain" onClick={() => setEmptying(true)}>
            Empty trash
          </Button>
        )
      })}
      {failed && <ErrorMessage onRetry={reload}>Loading the trash didn't work.</ErrorMessage>}
      {restoreFailed && <ErrorMessage>Restoring didn't work.</ErrorMessage>}
      {stored && !failed && (
        <Rows
          label="Trash"
          text="Hidden on every device and in exports, but not in files you already saved. After 30 days your phone deletes them for good."
        >
          {stored.length === 0 && <Row label="Nothing in the trash." />}
          {stored.length > 0 && !recoveryKey && (
            <Row label={entriesText(stored.length)}>
              <Button variant="plain" onClick={onUnlock}>
                Unlock to see them
              </Button>
            </Row>
          )}
          {rows.map(({ ids, title, status, due }) => (
            <ListRow
              key={ids[0]}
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
      )}
      {emptying && (
        <PasswordDialog
          title="Empty trash?"
          text="Emptying can't be undone: your phone then deletes these points for good."
          email={email}
          submit="Empty trash"
          busy="Emptying…"
          danger
          onSubmit={empty}
          onClose={() => setEmptying(false)}
        />
      )}
    </>
  )
}
