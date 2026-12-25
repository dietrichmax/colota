/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { type FormEvent, type ReactNode, useLayoutEffect, useRef, useState } from "react"
import type { MoveToTrash, TrashContent, TrashEntry } from "../../../history/trash.ts"
import { Button } from "../../ui/Button.tsx"
import { Dialog } from "../../ui/Dialog.tsx"
import { ErrorMessage } from "../../ui/ErrorMessage.tsx"
import { pointsText } from "./pointText.ts"

type Props = {
  title: string
  subtitle: string
  /** What goes to the trash, or null while nothing is picked. */
  content: TrashContent | null
  children?: ReactNode
  send: MoveToTrash
  onMoved: (entry: TrashEntry) => void
  onClose: () => void
}

/** Asks before days or a time span go to the trash; `children` are the fields that pick them. */
export function TrashDialog({ title, subtitle, content, children, send, onMoved, onClose }: Props) {
  const ref = useRef<HTMLDialogElement>(null)
  const [state, setState] = useState<"idle" | "moving" | "failed">("idle")

  useLayoutEffect(() => ref.current?.showModal(), [])

  async function move(event: FormEvent) {
    event.preventDefault()
    if (!content) return
    setState("moving")
    const entry = await send(content)
    if (!entry) return setState("failed")
    ref.current?.close()
    onMoved(entry)
  }

  return (
    <Dialog
      ref={ref}
      title={title}
      subtitle={`${subtitle} · ${pointsText(content?.points ?? 0)}`}
      busy={state === "moving"}
      onClose={onClose}
    >
      <form className="form-stack" onSubmit={move}>
        {children}
        <p className="card-text">
          The points are hidden here, in exports and in the app. You can restore them under Settings › Trash for 30
          days, then your phone deletes them for good.
        </p>
        {state === "failed" && <ErrorMessage>Moving to the trash didn't work. Try again.</ErrorMessage>}
        <div className="actions">
          <Button variant="plain" onClick={() => ref.current!.close()} disabled={state === "moving"}>
            Cancel
          </Button>
          <Button type="submit" variant="danger" disabled={!content || state === "moving"}>
            {state === "moving" ? "Moving…" : "Move to trash"}
          </Button>
        </div>
      </form>
    </Dialog>
  )
}
