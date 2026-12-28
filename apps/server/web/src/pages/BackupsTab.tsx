/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { useEffect, useRef, useState } from "react"
import { type Backups, type RestoreState, startBackup } from "../api/backups.ts"
import type { DiskSpace, Storage } from "../api/history.ts"
import { BackupList } from "../components/features/backups/BackupList.tsx"
import { BackupSchedule } from "../components/features/backups/BackupSchedule.tsx"
import { restoreText, whenText } from "../components/features/backups/backupText.ts"
import { focusTitle, type SectionHead } from "../components/features/settings/SettingsHead.tsx"
import { Button } from "../components/ui/Button.tsx"
import { ErrorMessage } from "../components/ui/ErrorMessage.tsx"
import { Row, Rows } from "../components/ui/Rows.tsx"
import { type Load, useFresh } from "../hooks/useLoad.ts"
import { diskNote, isNearlyFull } from "../utils/diskSpace.ts"
import { sizeText } from "../utils/sizeText.ts"
import "./BackupsTab.css"

/** How often the tab asks while a backup or restore runs; session reads are limited. */
const POLL_MS = 10_000

function DiskRow({ label, space }: { label: string; space: DiskSpace }) {
  return (
    <Row label={label} warning={isNearlyFull(space)}>
      {sizeText(space.used)} of {sizeText(space.total)}
    </Row>
  )
}

/** A restore started here, with what the page had read before it. */
export type StartedRestore = { restore: RestoreState; before: Backups }

type Props = {
  email: string
  head: SectionHead
  backups: Load<Backups | null>
  storage: Load<Storage>
  started: StartedRestore | null
  onStarted: (started: StartedRestore) => void
  /** A restore ended, so everything read before it can be old. */
  onRestored: () => void
}

export function BackupsTab({ email, head, backups, storage, started, onStarted, onRestored }: Props) {
  const { data, failed, reload } = backups
  const [starting, setStarting] = useState(false)
  const [startFailed, setStartFailed] = useState(false)
  // A restore holds every table, so the reads after it started can wait and time out until it ends.
  const waiting = started !== null && data === started.before
  const restoring = waiting || data?.restore?.state === "running"
  const backingUp = data?.backup?.state === "running"
  useFresh(backups)
  useFresh(storage)

  useEffect(() => {
    if (!restoring && !backingUp) return
    const timer = setTimeout(reload, POLL_MS)
    return () => clearTimeout(timer)
  }, [restoring, backingUp, data, failed, reload])

  const wasRestoring = useRef(restoring)
  useEffect(() => {
    if (wasRestoring.current && !restoring) onRestored()
    wasRestoring.current = restoring
  }, [restoring, onRestored])

  async function backUp() {
    setStarting(true)
    setStartFailed(false)
    setStartFailed(!(await startBackup()))
    setStarting(false)
    reload()
  }

  if (!data || (failed && !restoring)) {
    return (
      <>
        {head()}
        {failed && <ErrorMessage onRetry={reload}>Loading the backups didn't work.</ErrorMessage>}
      </>
    )
  }
  const { files, problem, lastFailure, backup } = data
  const restore = waiting ? started.restore : data.restore
  const server = storage.data?.disks?.server ?? null
  const folder = storage.data?.disks?.backups ?? null

  function restoreStarted(name: string) {
    onStarted({ restore: { name, state: "running" }, before: data! })
    reload()
    focusTitle()
  }

  return (
    <>
      {head({
        action: (
          <Button variant="plain" disabled={starting || backingUp} onClick={backUp}>
            {starting || backingUp ? "Backing up…" : "Back up now"}
          </Button>
        )
      })}
      <Rows label="Schedule">
        <BackupSchedule email={email} backups={data} onSaved={reload} />
        {problem && <Row label={problem} warning />}
        {lastFailure && (
          <Row label={`The backup on ${whenText(lastFailure.at)} didn't work: ${lastFailure.message}`} warning />
        )}
        {backup?.state === "failed" && (
          <Row label={`The backup by hand on ${whenText(backup.startedAt)} didn't work: ${backup.message}`} warning />
        )}
        {startFailed && <Row label="Starting the backup didn't work. Try again." warning />}
        {restore && <Row label={restoreText(restore)} warning={restore.state === "failed"} />}
      </Rows>
      {!problem && (
        <Rows
          label="Backups"
          footer="Anyone with a backup file can guess passwords offline. Copy backups to another machine only with a tool that encrypts them, such as restic."
        >
          {files.length === 0 && <Row label="No backups yet." />}
          <BackupList email={email} files={files} restoring={restoring} onStarted={restoreStarted} />
        </Rows>
      )}
      {(server || folder) && (
        <Rows label="Disk space" titled footer={diskNote(server, folder)}>
          {server && <DiskRow label="Server disk" space={server} />}
          {folder && <DiskRow label="Backup disk" space={folder} />}
        </Rows>
      )}
      {storage.failed && !restoring && (
        <ErrorMessage onRetry={storage.reload}>Loading the disk space didn't work.</ErrorMessage>
      )}
      <details className="backups-move">
        <summary>Move to a new computer</summary>
        <p className="card-text">
          Install Colota Server there, copy a backup into its backups folder, give it to the server's user with{" "}
          <code>sudo chown 65532:65532 &lt;file&gt;</code> and choose Restore from a backup on its first page. Everyone
          unlocks their history as before.
        </p>
      </details>
    </>
  )
}
