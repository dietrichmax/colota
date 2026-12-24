/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { type MouseEvent, type PointerEvent, type RefObject, useRef } from "react"

/**
 * Handlers for a `<dialog>` that close it on a click beside its card. The press must begin there too: text selected
 * with the mouse and let go outside the card ends in a click on the dialog as well.
 */
export function useCloseBeside(dialog: RefObject<HTMLDialogElement | null>) {
  const pressedBeside = useRef(false)
  return {
    onPointerDown: (event: PointerEvent) => {
      pressedBeside.current = event.target === dialog.current
    },
    onClick: (event: MouseEvent) => {
      if (pressedBeside.current && event.target === dialog.current) dialog.current?.close()
    }
  }
}
