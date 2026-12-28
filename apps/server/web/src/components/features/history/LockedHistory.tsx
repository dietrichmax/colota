/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { ReactNode } from "react"
import "../../ui/PanelHead.css"
import "./LockedHistory.css"

const ROWS = [60, 72, 50, 80, 64, 58]

/** The history page with placeholders for the list and the unlock form where the map was. */
export function LockedHistory({ accountMenu, children }: { accountMenu: ReactNode; children: ReactNode }) {
  return (
    <div className="workspace">
      <div className="workspace-panel">
        {accountMenu && (
          <div className="panel-head">
            {/* The form's title is the page's heading. */}
            <h1 aria-hidden="true">History</h1>
            <div className="panel-actions">{accountMenu}</div>
          </div>
        )}
        <div className="locked-list" aria-hidden="true">
          {ROWS.map((width, i) => (
            <span key={i} className="locked-row">
              <span className="locked-dot" />
              <span className="locked-lines">
                <span className="locked-bar" style={{ width: `${width}%` }} />
                <span className="locked-bar" style={{ width: `${width - 20}%` }} />
              </span>
            </span>
          ))}
        </div>
      </div>
      <div className="workspace-map locked-map">{children}</div>
    </div>
  )
}
