/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { useEffect, useRef, useState } from "react"
import { readAccount, readDays, readTrash } from "../api.ts"
import { saveFile } from "../history/exportFile.ts"
import { exportHistory, type ExportProgress } from "../history/exportHistory.ts"
import type { ExportFormat } from "../history/exportText.ts"
import { Button } from "./Button.tsx"
import { Card } from "./Card.tsx"
import { ErrorMessage } from "./ErrorMessage.tsx"
import { FormatDialog } from "./FormatDialog.tsx"
import { UploadIcon } from "./icons.tsx"

type State =
  | { kind: "idle" }
  | { kind: "running"; progress: ExportProgress | null }
  | { kind: "saved"; points: number; name: string; unreadable: number }
  | { kind: "empty" }
  | { kind: "failed" }

const wait = (seconds: number, signal: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const timer = setTimeout(resolve, seconds * 1000)
    const stop = () => {
      clearTimeout(timer)
      reject(signal.reason)
    }
    signal.addEventListener("abort", stop, { once: true })
  })

function progressText(progress: ExportProgress | null) {
  if (progress?.waitSeconds) return `The server limits how fast history is read. Going on in ${progress.waitSeconds} s.`
  const percent = progress ? Math.floor((progress.done / progress.total) * 100) : 0
  return `Exporting… ${percent}%. Keep this page open.`
}

type Props = { recoveryKey: Uint8Array | null; onUnlock: () => void }

/** Every point of the account as one file in the app's formats, opened and written in this browser. */
export function ExportHistoryCard({ recoveryKey, onUnlock }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const running = useRef<AbortController | null>(null)
  const [state, setState] = useState<State>({ kind: "idle" })

  // Locking zeroes the key, and leaving the page ends the export.
  useEffect(() => () => running.current?.abort(), [recoveryKey])

  async function start(format: ExportFormat) {
    if (!recoveryKey || running.current) return
    const controller = new AbortController()
    running.current = controller
    setState({ kind: "running", progress: null })
    try {
      const [account, trash] = await Promise.all([readAccount(), readTrash()])
      if (account?.firstDay == null || account.lastDay == null) return setState({ kind: "empty" })
      const range = { firstDay: account.firstDay, lastDay: account.lastDay, trash }
      const result = await exportHistory(
        format,
        recoveryKey,
        range,
        { read: readDays, wait },
        (progress) => setState({ kind: "running", progress }),
        controller.signal
      )
      if (result.points === 0 && result.unreadable === 0) return setState({ kind: "empty" })
      saveFile(result.file, result.name)
      setState({ kind: "saved", points: result.points, name: result.name, unreadable: result.unreadable })
    } catch {
      setState({ kind: controller.signal.aborted ? "idle" : "failed" })
    } finally {
      running.current = null
    }
  }

  function cancel() {
    running.current?.abort()
    setState({ kind: "idle" })
  }

  return (
    <Card>
      <h2>Export your history</h2>
      <p className="card-text">
        All your devices and years as one readable file, for QGIS, Google Earth or another app. Backups stay encrypted
        and only restore this server.
      </p>
      {!recoveryKey ? (
        <>
          <p className="card-text">Unlock your history first: only this browser can open your points.</p>
          <div className="actions">
            <Button onClick={onUnlock}>Unlock</Button>
          </div>
        </>
      ) : state.kind === "running" ? (
        <>
          <p className="card-text" role="status">
            {progressText(state.progress)}
          </p>
          <div className="actions">
            <Button variant="plain" onClick={cancel}>
              Cancel
            </Button>
          </div>
        </>
      ) : (
        <>
          {state.kind === "saved" && (
            <p className="card-text" role="status">
              Saved {state.points === 1 ? "1 point" : `${state.points.toLocaleString()} points`} as {state.name}.
            </p>
          )}
          {state.kind === "saved" && state.unreadable > 0 && (
            <ErrorMessage>
              {state.unreadable === 1 ? "1 part" : `${state.unreadable} parts`} of your history couldn't be opened, so
              some points are missing from the file.
            </ErrorMessage>
          )}
          {state.kind === "empty" && (
            <p className="card-text" role="status">
              There are no points to export yet.
            </p>
          )}
          {state.kind === "failed" && <ErrorMessage>The export didn't work. Try again.</ErrorMessage>}
          <div className="actions">
            <Button onClick={() => dialog.current!.showModal()}>
              <UploadIcon />
              Export all locations
            </Button>
          </div>
        </>
      )}
      <FormatDialog ref={dialog} title="Export all locations" subtitle="Every point, one entry each." onPick={start} />
    </Card>
  )
}
