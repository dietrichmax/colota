/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { type ReactNode, useLayoutEffect, useRef, useState } from "react"
import { Button } from "./Button.tsx"
import { Dialog } from "./Dialog.tsx"
import { ErrorMessage } from "./ErrorMessage.tsx"

type Props = {
  title: string
  children: ReactNode
  /** What the button says, and what it says while `onConfirm` runs. */
  confirm: string
  busy: string
  danger?: boolean
  /** The dialog closes once it resolves; when it throws, `problem` words why. */
  onConfirm: () => Promise<void>
  problem: (failure: unknown) => string
  onClose: () => void
}

/** Asks before it runs something. Open while mounted. */
export function ConfirmDialog({ title, children, confirm, busy, danger, onConfirm, problem, onClose }: Props) {
  const ref = useRef<HTMLDialogElement>(null)
  const [running, setRunning] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useLayoutEffect(() => ref.current?.showModal(), [])

  async function run() {
    setRunning(true)
    setError(null)
    try {
      await onConfirm()
      ref.current?.close()
    } catch (failure) {
      setError(problem(failure))
      setRunning(false)
    }
  }

  return (
    <Dialog ref={ref} title={title} busy={running} onClose={onClose}>
      {children}
      {error && <ErrorMessage>{error}</ErrorMessage>}
      <div className="actions">
        <Button variant="plain" onClick={() => ref.current?.close()} disabled={running}>
          Cancel
        </Button>
        <Button variant={danger ? "danger" : "primary"} disabled={running} onClick={run}>
          {running ? busy : confirm}
        </Button>
      </div>
    </Dialog>
  )
}
