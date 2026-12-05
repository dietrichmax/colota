/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { ReactNode } from "react"
import "./ListRow.css"

type Props = {
  icon: ReactNode
  title: string
  status: string
  /** A success dot before the status; the words carry the state, the dot only repeats it. */
  dot?: boolean
  actions?: ReactNode
  /** Shown under the row, as a phone's removal form. */
  children?: ReactNode
}

export function ListRow({ icon, title, status, dot, actions, children }: Props) {
  return (
    <div className="row list-row">
      <div className="list-row-main">
        <span className="list-row-icon">{icon}</span>
        <span className="list-row-text">
          <span className="list-row-title">{title}</span>
          <span className="list-row-status">
            {dot && <span className="list-row-dot" />}
            {status}
          </span>
        </span>
        {actions && <span className="list-row-actions">{actions}</span>}
      </div>
      {children}
    </div>
  )
}
