/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { ReactNode } from "react"
import "../../ui/PanelHead.css"
import "./LockedHistory.css"

const ROWS = [60, 72, 50, 80, 64, 58]

/** The history page with placeholders for the list and the map, the unlock dialog over the map. */
export function LockedHistory({ accountMenu, children }: { accountMenu: ReactNode; children: ReactNode }) {
  return (
    <div className="workspace">
      <div className="workspace-panel">
        <div className="panel-head">
          <h1>History</h1>
          <div className="panel-actions">{accountMenu}</div>
        </div>
        <div className="locked-list" aria-hidden="true">
          <span className="locked-bar" style={{ width: "55%" }} />
          {ROWS.map((width, i) => (
            <span key={i} className="locked-row">
              <span className="locked-dot" />
              <span className="locked-bar" style={{ width: `${width}%` }} />
            </span>
          ))}
        </div>
      </div>
      <div className="workspace-map locked-map">{children}</div>
    </div>
  )
}
