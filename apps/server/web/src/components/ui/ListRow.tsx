/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { ReactNode } from "react"
import "./ListRow.css"

type Props = {
  title: string
  status: string
  /** A short value before the actions, as a user's storage. */
  side?: string
  actions?: ReactNode
}

export function ListRow({ title, status, side, actions }: Props) {
  return (
    <div className="row">
      <span className="list-row-text">
        <span className="list-row-title">{title}</span>
        <span className="list-row-status">{status}</span>
      </span>
      {side && <span className="list-row-side">{side}</span>}
      {actions}
    </div>
  )
}
