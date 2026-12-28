/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { type FocusEvent, type PointerEvent, type ReactNode, useCallback, useEffect, useRef } from "react"
import { NEXT_POSITION, settle, SHEET_HEIGHT, sheetHeight, type SheetPosition } from "./sheetPosition.ts"
import "./Sheet.css"

const PRESS: Record<SheetPosition, string> = {
  down: "Show the list",
  half: "Show the whole list",
  up: "Show the map"
}

// A finger moves this much during a tap.
const SLOP_PX = 6

// A finger that rested this long before it let go doesn't flick.
const REST_MS = 80

type Props = {
  /** Null without a list to pull up: then the sheet is as high as what it says, under the map. */
  position: SheetPosition | null
  onMove: (position: SheetPosition) => void
  children: ReactNode
}

type Drag = { fromY: number; fromHeight: number; y: number; at: number; speed: number }

/**
 * The list over a phone's map, pulled by its handle or by anything marked `data-grip`. On a wider screen it leaves no
 * box, so its content is part of the panel.
 */
export function Sheet({ position, onMove, children }: Props) {
  const sheet = useRef<HTMLDivElement>(null)
  const body = useRef<HTMLDivElement>(null)
  const drag = useRef<Drag | null>(null)
  const dragged = useRef(false)

  /** Down, the figures show, else the picked row; again on every step of a move, since the list's height moves with it. */
  const keep = useCallback(() => {
    if (sheet.current!.dataset.position === "down") body.current!.scrollTop = 0
    else body.current!.querySelector('[data-picked="true"]')?.scrollIntoView({ block: "nearest" })
  }, [])
  useEffect(keep, [keep, position])
  // A load that ends without a list takes the handle away, which can be held just then.
  useEffect(() => {
    if (position) return
    drag.current = null
    delete sheet.current!.dataset.dragging
  }, [position])
  useEffect(() => {
    const resized = new ResizeObserver(keep)
    resized.observe(body.current!)
    return () => resized.disconnect()
  }, [keep])

  const room = () => sheet.current!.closest(".workspace")!.querySelector(".workspace-map")!.clientHeight

  function start(event: PointerEvent) {
    // A button or link inside a grip is pressed, not dragged.
    const grip = (event.target as Element).closest("[data-grip], button, a")
    // None on a wider screen, where there is no sheet to pull.
    const height = sheet.current!.offsetHeight
    dragged.current = false
    if (!position || !grip?.matches("[data-grip]") || !height || event.button !== 0) return
    grip.setPointerCapture(event.pointerId)
    drag.current = { fromY: event.clientY, fromHeight: height, y: event.clientY, at: event.timeStamp, speed: 0 }
  }

  function move({ clientY, timeStamp }: PointerEvent) {
    const held = drag.current
    if (!held || (!dragged.current && Math.abs(held.fromY - clientY) < SLOP_PX)) return
    dragged.current = true
    held.speed = (held.y - clientY) / Math.max(1, timeStamp - held.at)
    held.y = clientY
    held.at = timeStamp
    const height = held.fromHeight + held.fromY - clientY
    sheet.current!.dataset.dragging = "true"
    sheet.current!.style.height = `${Math.min(room(), Math.max(sheetHeight("down", room()), height))}px`
  }

  function end({ timeStamp }: PointerEvent) {
    const held = drag.current
    drag.current = null
    if (!held || !dragged.current) return
    const next = settle(sheet.current!.offsetHeight, room(), timeStamp - held.at > REST_MS ? 0 : held.speed)
    delete sheet.current!.dataset.dragging
    // React leaves the height alone when the sheet stays where it was.
    sheet.current!.style.height = SHEET_HEIGHT[next]
    onMove(next)
  }

  /** The keyboard reaches rows the lowered sheet hides. */
  function openForFocus({ target }: FocusEvent) {
    if (position === "down" && target.matches(":focus-visible")) onMove("half")
  }

  return (
    <div
      ref={sheet}
      className="sheet"
      data-position={position ?? "none"}
      style={{ height: position ? SHEET_HEIGHT[position] : undefined }}
      onPointerDown={start}
      onPointerMove={move}
      onPointerUp={end}
      onPointerCancel={end}
    >
      {position && (
        <button
          type="button"
          className="sheet-handle pressable"
          data-grip
          aria-label={PRESS[position]}
          // The click that ends a drag counts for nothing. One from the keyboard has no `detail`.
          onClick={({ detail }) => (!detail || !dragged.current) && onMove(NEXT_POSITION[position])}
        />
      )}
      <div ref={body} className="sheet-body" onFocus={openForFocus}>
        {children}
      </div>
    </div>
  )
}
