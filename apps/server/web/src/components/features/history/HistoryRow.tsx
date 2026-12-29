/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { type ReactNode, useEffect, useRef } from "react"
import "./HistoryRow.css"

type Props = {
  /** Left out where a press opens another range and picks nothing. */
  picked?: boolean
  label?: string
  disabled?: boolean
  onPress: () => void
  children: ReactNode
  /** Shown under the row's text, picked or not. */
  below?: ReactNode
  /** Shown at the end of the picked row. */
  actions?: ReactNode
}

/** A row of the list beside the map; picked, there or on the map, it scrolls into view and opens on its actions. */
export function HistoryRow({ picked, label, disabled, onPress, children, below, actions }: Props) {
  const row = useRef<HTMLLIElement>(null)
  useEffect(() => {
    if (picked) row.current!.scrollIntoView({ block: "nearest" })
  }, [picked])
  return (
    <li ref={row} className="history-row" data-picked={picked}>
      <button
        type="button"
        id={picked ? "picked-row" : undefined}
        className="pressable"
        disabled={disabled}
        aria-expanded={disabled ? undefined : picked}
        aria-label={label}
        onClick={onPress}
      >
        {children}
      </button>
      {below}
      {picked && <div className="history-row-actions">{actions}</div>}
    </li>
  )
}
