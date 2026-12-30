/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { useEffect, useSyncExternalStore } from "react"
import { createPortal } from "react-dom"
import "./Snackbar.css"

const SHOWN_MS = 8000

const topElement = () => document.fullscreenElement ?? document.querySelector(".photo-dialog[open]") ?? document.body

function onTopElement(changed: () => void) {
  document.addEventListener("fullscreenchange", changed)
  // For a dialog that opens or closes. Neither bubbles.
  document.addEventListener("toggle", changed, true)
  document.addEventListener("close", changed, true)
  return () => {
    document.removeEventListener("fullscreenchange", changed)
    document.removeEventListener("toggle", changed, true)
    document.removeEventListener("close", changed, true)
  }
}

type Props = { message: string; action?: { label: string; onClick: () => void }; onClose: () => void }

/**
 * A short note at the bottom of the screen, gone after a few seconds. Give it a new `key` for a new note. While a map or
 * a photo fills the screen it goes inside it, since nothing else shows or can be clicked then.
 */
export function Snackbar({ message, action, onClose }: Props) {
  const container = useSyncExternalStore(onTopElement, topElement)
  useEffect(() => {
    const timer = setTimeout(onClose, SHOWN_MS)
    return () => clearTimeout(timer)
  }, [onClose])

  return createPortal(
    <div className="snackbar floating" role="status">
      <span>{message}</span>
      {action && (
        <button type="button" className="pressable snackbar-action" onClick={action.onClick}>
          {action.label}
        </button>
      )}
    </div>,
    container
  )
}
