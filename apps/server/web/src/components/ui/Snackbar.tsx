/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { useEffect } from "react"
import "./Snackbar.css"

const SHOWN_MS = 8000

type Props = { message: string; action?: { label: string; onClick: () => void }; onClose: () => void }

/** A short note at the bottom of the screen, gone after a few seconds. Give it a new `key` for a new note. */
export function Snackbar({ message, action, onClose }: Props) {
  useEffect(() => {
    const timer = setTimeout(onClose, SHOWN_MS)
    return () => clearTimeout(timer)
  }, [onClose])

  return (
    <div className="snackbar floating" role="status">
      <span>{message}</span>
      {action && (
        <button type="button" className="snackbar-action" onClick={action.onClick}>
          {action.label}
        </button>
      )}
    </div>
  )
}
