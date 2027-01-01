/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { useCallback, useState } from "react"
import { emptyTrash, restoreTrash, type StoredTrash } from "../api/history.ts"
import { entriesText, trashRows } from "../components/features/history/trashText.ts"
import { focusTitle, type SectionHead } from "../components/features/settings/SettingsHead.tsx"
import { Button } from "../components/ui/Button.tsx"
import { ConfirmDialog } from "../components/ui/ConfirmDialog.tsx"
import { ErrorMessage } from "../components/ui/ErrorMessage.tsx"
import { ListRow } from "../components/ui/ListRow.tsx"
import { Row, Rows } from "../components/ui/Rows.tsx"
import { openTrash } from "../history/trash.ts"
import { type Load, useFresh, useLoad } from "../hooks/useLoad.ts"
import { today } from "../utils/dates.ts"
import { errorMessage } from "../utils/refusedMessage.ts"

type Props = {
  head: SectionHead
  trash: Load<StoredTrash[]>
  /** Null while no password can open the history. */
  recoveryKey: Uint8Array | null
}

export function TrashTab({ head, trash, recoveryKey }: Props) {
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

  async function empty() {
    await emptyTrash()
    reload()
    focusTitle()
  }

  const now = Date.now()
  const failed = trash.failed || opened.failed
  const rows = trashRows(opened.data ?? [], now, today())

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
          {stored.length > 0 && !recoveryKey && <Row label={entriesText(stored.length)} />}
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
        <ConfirmDialog
          title="Empty trash?"
          confirm="Empty trash"
          busy="Emptying…"
          danger
          onConfirm={empty}
          problem={(error) => errorMessage(error, "Emptying the trash")}
          onClose={() => setEmptying(false)}
        >
          <p className="card-text">Emptying can't be undone: your phone then deletes these points for good.</p>
        </ConfirmDialog>
      )}
    </>
  )
}
