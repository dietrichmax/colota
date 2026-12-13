/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { useCallback, useEffect, useState } from "react"
import { type Backups, type Me, readBackups, type RestoreState, SignedOut, startBackup } from "../api.ts"
import { BackupList } from "../components/features/backups/BackupList.tsx"
import { BackupSchedule } from "../components/features/backups/BackupSchedule.tsx"
import { restoreText, whenText } from "../components/features/backups/backupText.ts"
import { Button } from "../components/ui/Button.tsx"
import { ErrorMessage } from "../components/ui/ErrorMessage.tsx"
import { CheckIcon } from "../components/ui/icons.tsx"
import { Row, Rows } from "../components/ui/Rows.tsx"
import { useLoad } from "../hooks/useLoad.ts"
import { sizeText } from "../utils/sizeText.ts"
import "./BackupsTab.css"

/** How often the tab asks while a backup or restore runs; session reads are limited. */
const POLL_MS = 10_000

type Props = { me: Me; onSignedOut: () => void }

export function BackupsTab({ me, onSignedOut }: Props) {
  if (me.role !== "admin") {
    return (
      <Rows label="This server" titled>
        <Row label="Version">{me.version}</Row>
      </Rows>
    )
  }
  return <AdminBackups me={me} onSignedOut={onSignedOut} />
}

function AdminBackups({ me, onSignedOut }: Props) {
  // A restore can bring back a state without this session.
  const read = useCallback(
    () =>
      readBackups().catch((error) => {
        if (error instanceof SignedOut) onSignedOut()
        throw error
      }),
    [onSignedOut]
  )
  const { data, failed, reload } = useLoad(read)
  const [starting, setStarting] = useState(false)
  const [startFailed, setStartFailed] = useState(false)
  // A restore holds every table, so the reads after it started can wait and time out until it ends.
  const [started, setStarted] = useState<{ restore: RestoreState; before: Backups | undefined } | null>(null)
  const waiting = started !== null && data === started.before
  const restoring = waiting || data?.restore?.state === "running"
  const backingUp = data?.backup?.state === "running"

  useEffect(() => {
    if (!restoring && !backingUp) return
    const timer = setTimeout(reload, POLL_MS)
    return () => clearTimeout(timer)
  }, [restoring, backingUp, data, failed, reload])

  async function backUp() {
    setStarting(true)
    setStartFailed(false)
    setStartFailed(!(await startBackup()))
    setStarting(false)
    reload()
  }

  function restoreStarted(name: string) {
    setStarted({ restore: { name, startedAt: new Date().toISOString(), state: "running" }, before: data })
    reload()
  }

  if (failed && !restoring) {
    return (
      <ErrorMessage>
        Loading the backups didn't work.{" "}
        <Button variant="plain" onClick={reload}>
          Try again
        </Button>
      </ErrorMessage>
    )
  }
  if (!data) return null
  const { files, problem, lastFailure, backup, server } = data
  const restore = waiting ? started.restore : data.restore
  const update = files.find((file) => "kind" in file && file.kind === "before-update" && file.updateTo === me.version)

  return (
    <div className="backups">
      <div className="backups-grid">
        <div className="backups-main">
          <Rows label="Last update" titled>
            <div className="row backups-version">
              <CheckIcon />
              Version {me.version} is running
            </div>
            {update && <Row label="Updated">{whenText(update.createdAt)}</Row>}
            {update && <Row label="Backup before the update">{sizeText(update.bytes)}</Row>}
            <Row label="Running since">{whenText(server.startedAt)}</Row>
          </Rows>
          <Rows
            label="Backups"
            titled
            action={
              <Button variant="secondary" disabled={starting || backingUp} onClick={backUp}>
                {starting || backingUp ? "Backing up…" : "Back up now"}
              </Button>
            }
            footer="Anyone with a backup file can guess passwords offline, so copy backups to another machine only with a tool that encrypts them, such as restic."
          >
            <BackupSchedule email={me.email} backups={data} onSaved={reload} />
            {problem && <Row label={problem} warning />}
            {lastFailure && (
              <Row label={`The backup on ${whenText(lastFailure.at)} didn't work: ${lastFailure.message}`} warning />
            )}
            {backup?.state === "failed" && (
              <Row
                label={`The backup by hand on ${whenText(backup.startedAt)} didn't work: ${backup.message}`}
                warning
              />
            )}
            {startFailed && <Row label="Starting the backup didn't work. Try again." warning />}
            {restore && <Row label={restoreText(restore)} warning={restore.state === "failed"} />}
            {!problem && files.length === 0 && <Row label="No backups yet." />}
            <BackupList email={me.email} files={files} restoring={restoring} onStarted={restoreStarted} />
          </Rows>
        </div>
        <div className="backups-side">
          <Rows label="This server" titled>
            <Row label="Memory">{sizeText(server.memory)}</Row>
            <Row label="Database">{sizeText(server.database)}</Row>
            <Row label="Users">{server.users.toLocaleString()}</Row>
          </Rows>
          <section className="backups-move">
            <h2>Moving to a new computer</h2>
            <p className="card-text">
              Install Colota Server there and start it, copy a backup into its backups folder, give it to the server's
              user with <code>sudo chown 65532:65532 &lt;file&gt;</code> and restore it with{" "}
              <code>docker compose run --rm colota admin.cjs restore &lt;file&gt;</code>. Everyone unlocks their history
              as before.
            </p>
          </section>
        </div>
      </div>
    </div>
  )
}
