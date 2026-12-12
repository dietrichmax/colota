/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { ReactNode } from "react"
import { ChevronRightIcon } from "./icons.tsx"
import "./PickList.css"

type Props = {
  icon: ReactNode
  label: string
  sub: string
  /** A dot before the line; the words carry the state, the dot only repeats it. */
  dot?: "success" | "warning"
}

/** The inside of a row in a `.pick-list`: a glyph, a name over a line and a chevron. The row is the caller's link or button. */
export function PickRow({ icon, label, sub, dot }: Props) {
  return (
    <>
      {icon}
      <span className="pick-row-text">
        <span className="pick-row-label">{label}</span>
        <span className="pick-row-sub">
          {dot && <span className={`pick-row-dot ${dot}`} />}
          {sub}
        </span>
      </span>
      <span className="pick-row-chevron">
        <ChevronRightIcon />
      </span>
    </>
  )
}
