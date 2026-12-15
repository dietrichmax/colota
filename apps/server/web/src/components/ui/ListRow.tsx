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
  actions?: ReactNode
  /** Shown under the row, as a user's reset form. */
  children?: ReactNode
}

export function ListRow({ icon, title, status, actions, children }: Props) {
  return (
    <div className="row list-row">
      <div className="list-row-main">
        <span className="list-row-icon">{icon}</span>
        <span className="list-row-text">
          <span className="list-row-title">{title}</span>
          <span className="list-row-status">{status}</span>
        </span>
        {actions && <span className="list-row-actions">{actions}</span>}
      </div>
      {children && <div className="well">{children}</div>}
    </div>
  )
}
