/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { useEffect, useRef, useState } from "react"
import type { BackupFile } from "../api/backups.ts"
import {
  listSetupBackups,
  readSetupStatus,
  type SetupBackups,
  type SetupRefusal,
  type SetupStatus,
  startSetupRestore
} from "../api/setup.ts"
import { BackupRow } from "../components/features/backups/BackupList.tsx"
import { restoredText, restoreText } from "../components/features/backups/backupText.ts"
import { BackLink } from "../components/ui/BackLink.tsx"
import { Button } from "../components/ui/Button.tsx"
import { ErrorMessage } from "../components/ui/ErrorMessage.tsx"
import { PageHeading } from "../components/ui/PageHeading.tsx"
import { Row, Rows } from "../components/ui/Rows.tsx"
import { usePoll } from "../hooks/usePoll.ts"
import { tooManyAttempts } from "../utils/tooManyAttempts.ts"
import "./SetupRestore.css"

const POLL_MS = 2000

const isOver = (status: SetupStatus) => !status.needed || status.restore !== "running"

type View = { kind: "list" } | { kind: "running"; createdAt?: string } | { kind: "done"; createdAt?: string }

type Props = {
  token: string
  /** The page opened on a restore that runs. */
  running: boolean
  /** Back to the first step, with why when the token was wrong or missing. */
  onBack: (message?: string) => void
  onSignIn: () => void
}

/** Restores a backup from the server's folder in place of the setup, as on a new computer. */
export function SetupRestore({ token, running, onBack, onSignIn }: Props) {
  const heading = useRef<HTMLHeadingElement>(null)
  const [view, setView] = useState<View>(running ? { kind: "running" } : { kind: "list" })
  const [backups, setBackups] = useState<SetupBackups | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const [starting, setStarting] = useState(false)
  const [reads, setReads] = useState(0)

  useEffect(() => heading.current?.focus(), [view.kind])

  /** A 409 is a running restore or a server set up meanwhile, which only the status tells apart. */
  async function refused(result: SetupRefusal, what: "Reading the backups" | "Starting the restore") {
    if (result.kind === "wrongToken") return onBack(token ? "Wrong setup token." : "Enter the setup token first.")
    if (result.kind === "limited") return setMessage(tooManyAttempts(result.retryAfterSeconds))
    const status = result.kind === "busy" ? await readSetupStatus().catch(() => null) : null
    if (status?.restore === "running") setView({ kind: "running" })
    else if (status && !status.needed) setMessage("This server was set up meanwhile. Reload the page to sign in.")
    else setMessage(`${what} didn't work. Try again.`)
  }

  useEffect(() => {
    if (view.kind !== "list") return
    let stale = false
    listSetupBackups(token).then((result) => {
      if (stale) return
      if (result.kind === "ok") setBackups(result.backups)
      else refused(result, "Reading the backups")
    })
    return () => {
      stale = true
    }
  }, [view.kind, reads, token])

  function lookAgain() {
    setMessage(null)
    setReads((count) => count + 1)
  }

  async function restore(file: BackupFile) {
    setStarting(true)
    setMessage(null)
    const result = await startSetupRestore(file.name, token)
    setStarting(false)
    if (result.kind === "ok") setView({ kind: "running", createdAt: file.createdAt })
    else if (result.kind === "gone") {
      setMessage("This backup is gone from the folder.")
      setReads((count) => count + 1)
    } else refused(result, "Starting the restore")
  }

  function ended(status: SetupStatus, createdAt?: string) {
    if (!status.needed && status.restore !== "failed") return setView({ kind: "done", createdAt })
    if (status.restore !== "failed") setMessage("The server restarted before the restore was done, so nothing changed.")
    setView({ kind: "list" })
  }

  if (view.kind === "running") {
    return (
      <div className="content">
        <PageHeading
          ref={heading}
          title="Restoring the backup"
          subtitle="This takes a few minutes for a long history. You can keep this page open or reload it."
        />
        <RestoreWatch onEnd={(status) => ended(status, view.createdAt)} />
      </div>
    )
  }

  if (view.kind === "done") {
    return (
      <div className="content">
        <PageHeading ref={heading} title="Backup restored" subtitle={restoredText(view.createdAt)} />
        <p className="card-text">
          A phone paired after this backup has to be paired again. Points that phones sent after it stay on the phones
          for now.
        </p>
        <div className="actions">
          <Button onClick={onSignIn}>Sign in</Button>
        </div>
      </div>
    )
  }

  const failed = backups?.restore?.state === "failed" ? backups.restore : null
  return (
    <div className="content setup-restore">
      <BackLink label="Set up" onClick={() => onBack()} />
      <PageHeading
        ref={heading}
        title="Restore from a backup"
        subtitle="This server takes over everything the backup holds: every account with its phones and history, and the backup schedule. Everyone signs in and unlocks their history as before."
      />
      {failed && <ErrorMessage>{restoreText(failed)}</ErrorMessage>}
      {backups && (
        <Rows
          label={`Backups in ${backups.dir}`}
          titled
          action={
            <Button variant="secondary" disabled={starting} onClick={lookAgain}>
              Look again
            </Button>
          }
          footer={
            <>
              No backup here? Copy it into this folder, give it to the server's user with{" "}
              <code>sudo chown 65532:65532 &lt;file&gt;</code> and look again.
            </>
          }
        >
          {backups.problem && <Row label={backups.problem} warning />}
          {!backups.problem && backups.files.length === 0 && <Row label="There are no backups in this folder." />}
          {backups.files.map((file) => (
            <BackupRow key={file.name} file={file} disabled={starting} onRestore={() => restore(file)} />
          ))}
        </Rows>
      )}
      {message && <ErrorMessage>{message}</ErrorMessage>}
      {message && !backups && (
        <div className="actions">
          <Button variant="secondary" onClick={lookAgain}>
            Try again
          </Button>
        </div>
      )}
    </div>
  )
}

/** Asks for the status while a restore runs; a new one for each restore, so it starts without an old answer. */
function RestoreWatch({ onEnd }: { onEnd: (status: SetupStatus) => void }) {
  const status = usePoll(readSetupStatus, true, POLL_MS, isOver)
  useEffect(() => {
    if (status && isOver(status)) onEnd(status)
  }, [status])
  return null
}
