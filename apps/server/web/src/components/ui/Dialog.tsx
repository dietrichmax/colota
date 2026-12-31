/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { type ReactNode, type RefObject, useId } from "react"
import { useCloseBeside } from "../../hooks/useCloseBeside.ts"
import "./Dialog.css"

type Props = {
  ref: RefObject<HTMLDialogElement | null>
  title: string
  subtitle?: string
  className?: string
  children: ReactNode
  /** Keeps the dialog open while it works, so a failure still has a place to show. */
  busy?: boolean
  onClose?: () => void
}

/** A modal card with a title; a click beside it closes it. Opened with `showModal()`. */
export function Dialog({ ref, title, subtitle, className, children, busy, onClose }: Props) {
  const titleId = useId()
  const closeBeside = useCloseBeside(ref)
  return (
    <dialog
      ref={ref}
      className={className ? `dialog floating ${className}` : "dialog floating"}
      aria-labelledby={titleId}
      closedby={busy ? "none" : undefined}
      // For a browser without closedby
      onCancel={(event) => busy && event.preventDefault()}
      onClose={onClose}
      {...(busy ? {} : closeBeside)}
    >
      <div className="dialog-body">
        <div>
          <h2 id={titleId}>{title}</h2>
          {subtitle && <p className="dialog-subtitle">{subtitle}</p>}
        </div>
        {children}
      </div>
    </dialog>
  )
}
