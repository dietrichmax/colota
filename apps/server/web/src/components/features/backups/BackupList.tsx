/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { useState } from "react"
import { type BackupFile, startRestore } from "../../../api/backups.ts"
import { RequestError } from "../../../api/request.ts"
import { errorMessage } from "../../../utils/refusedMessage.ts"
import { sizeText } from "../../../utils/sizeText.ts"
import { Button } from "../../ui/Button.tsx"
import { ConfirmDialog } from "../../ui/ConfirmDialog.tsx"
import { fileWhenText, kindText, whenText } from "./backupText.ts"
import "./BackupList.css"

type Props = {
  files: BackupFile[]
  /** While a restore runs, no other starts. */
  restoring: boolean
  onStarted: (name: string) => void
}

function restoreProblem(error: unknown): string {
  const status = error instanceof RequestError ? error.status : null
  if (status === 404) return "This backup is gone from the folder."
  if (status === 409) return "A restore is running. Wait until it's done."
  return errorMessage(error, "Starting the restore")
}

/** The backups newest first, each with Restore. */
export function BackupList({ files, restoring, onStarted }: Props) {
  const [picked, setPicked] = useState<BackupFile | null>(null)

  async function restore(name: string) {
    await startRestore(name)
    onStarted(name)
  }

  return (
    <>
      {files.map((file) => (
        <BackupRow key={file.name} file={file} disabled={restoring} onRestore={() => setPicked(file)} />
      ))}
      {picked && (
        <ConfirmDialog
          title="Restore this backup?"
          confirm="Restore server"
          busy="Starting…"
          danger
          onConfirm={() => restore(picked.name)}
          problem={restoreProblem}
          onClose={() => setPicked(null)}
        >
          <p className="card-text">
            This brings all accounts, phones, sessions and passwords back to {whenText(picked.createdAt)}. Later changes
            are lost and every live link ends. Colota saves a backup of the current server first.
          </p>
        </ConfirmDialog>
      )}
    </>
  )
}

/** A backup's date, kind and size in fixed columns, Restore after them on a backup this version restores. */
export function BackupRow({
  file,
  disabled,
  onRestore
}: {
  file: BackupFile
  disabled: boolean
  onRestore: () => void
}) {
  return (
    <div className="row backup-row">
      <span className="backup-when">{fileWhenText(file.createdAt)}</span>
      <span className={"kind" in file ? "backup-kind" : "backup-kind warning"}>
        {kindText(file)}
        {"kind" in file ? (
          file.restoreWith && <span className="backup-note">Needs version {file.restoreWith} or later to restore</span>
        ) : (
          <span className="backup-note">{file.name}</span>
        )}
      </span>
      <span className="backup-size">{sizeText(file.bytes)}</span>
      {"kind" in file && !file.restoreWith && (
        <Button
          variant="plain"
          disabled={disabled}
          aria-label={`Restore the backup of ${whenText(file.createdAt)}`}
          onClick={onRestore}
        >
          Restore
        </Button>
      )}
    </div>
  )
}
