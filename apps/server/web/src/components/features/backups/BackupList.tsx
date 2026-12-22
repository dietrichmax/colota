/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { type ReactNode, useState } from "react"
import { type BackupFile, startRestore } from "../../../api.ts"
import { loginKey } from "../../../password/index.ts"
import { passwordMessage } from "../../../utils/passwordMessage.ts"
import { withLoginKey } from "../../../utils/signIn.ts"
import { sizeText } from "../../../utils/sizeText.ts"
import { Button } from "../../ui/Button.tsx"
import { RestoreIcon } from "../../ui/icons.tsx"
import { PasswordForm } from "../../ui/PasswordForm.tsx"
import { fileWhenText, kindText, whenText } from "./backupText.ts"
import "./BackupList.css"

type Props = {
  email: string
  files: BackupFile[]
  /** While a restore runs, no other starts. */
  restoring: boolean
  onStarted: (name: string) => void
}

/** The backups newest first, each with Restore behind the password. */
export function BackupList({ email, files, restoring, onStarted }: Props) {
  const [picked, setPicked] = useState<string | null>(null)

  async function restore(name: string, password: string): Promise<string | null> {
    const result = await withLoginKey(email, password, loginKey, (key) => startRestore(name, key))
    if (result.kind === "gone") return "This backup is gone from the folder."
    if (result.kind === "running") return "A restore is running. Wait until it's done."
    if (result.kind !== "ok") return passwordMessage(result, "Starting the restore")
    setPicked(null)
    onStarted(name)
    return null
  }

  return files.map((file) => (
    <BackupRow
      key={file.name}
      file={file}
      disabled={restoring}
      onRestore={picked === file.name ? undefined : () => setPicked(file.name)}
    >
      {picked === file.name && (
        <div className="backup-restore">
          <p className="card-text">
            Restoring puts this server back to {whenText(file.createdAt)}: every account, phone, session and password as
            it was then. Whatever came after is gone, every live link ends and the current state is saved as a backup
            first. Enter your password to restore.
          </p>
          <PasswordForm
            email={email}
            submit="Restore"
            busy="Starting…"
            onSubmit={(password) => restore(file.name, password)}
            onCancel={() => setPicked(null)}
            danger
          />
        </div>
      )}
    </BackupRow>
  ))
}

type RowProps = {
  file: BackupFile
  disabled: boolean
  /** Shows Restore on a backup this version restores. */
  onRestore?: () => void
  children?: ReactNode
}

/** A backup's date, kind and size in fixed columns, Restore after them, and what Restore opens under them. */
export function BackupRow({ file, disabled, onRestore, children }: RowProps) {
  return (
    <div className="row backup-file">
      <div className="backup-line">
        <span className="backup-when">{fileWhenText(file.createdAt)}</span>
        <span className={"kind" in file ? "backup-kind" : "backup-kind warning"}>
          {kindText(file)}
          {"kind" in file ? (
            file.restoreWith && (
              <span className="backup-note">Needs version {file.restoreWith} or later to restore</span>
            )
          ) : (
            <span className="backup-note">{file.name}</span>
          )}
        </span>
        <span className="backup-size">{sizeText(file.bytes)}</span>
        {onRestore && "kind" in file && !file.restoreWith && (
          <Button
            variant="plain"
            disabled={disabled}
            aria-label={`Restore the backup of ${whenText(file.createdAt)}`}
            onClick={onRestore}
          >
            <RestoreIcon />
            Restore
          </Button>
        )}
      </div>
      {children}
    </div>
  )
}
