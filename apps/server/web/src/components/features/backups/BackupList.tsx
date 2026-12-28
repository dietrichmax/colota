/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { useState } from "react"
import { type BackupFile, startRestore } from "../../../api/backups.ts"
import { loginKey } from "../../../password/index.ts"
import { passwordMessage } from "../../../utils/passwordMessage.ts"
import { withLoginKey } from "../../../utils/signIn.ts"
import { sizeText } from "../../../utils/sizeText.ts"
import { Button } from "../../ui/Button.tsx"
import { PasswordDialog } from "../../ui/PasswordDialog.tsx"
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
  const [picked, setPicked] = useState<BackupFile | null>(null)

  async function restore(name: string, password: string): Promise<string | null> {
    const result = await withLoginKey(email, password, loginKey, (key) => startRestore(name, key))
    if (result.kind === "gone") return "This backup is gone from the folder."
    if (result.kind === "running") return "A restore is running. Wait until it's done."
    if (result.kind !== "ok") return passwordMessage(result, "Starting the restore")
    onStarted(name)
    return null
  }

  return (
    <>
      {files.map((file) => (
        <BackupRow key={file.name} file={file} disabled={restoring} onRestore={() => setPicked(file)} />
      ))}
      {picked && (
        <PasswordDialog
          title="Restore this backup?"
          text={`This brings all accounts, phones, sessions and passwords back to ${whenText(picked.createdAt)}. Later changes are lost and every live link ends. Colota saves a backup of the current server first.`}
          email={email}
          submit="Restore server"
          busy="Starting…"
          danger
          onSubmit={(password) => restore(picked.name, password)}
          onClose={() => setPicked(null)}
        />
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
