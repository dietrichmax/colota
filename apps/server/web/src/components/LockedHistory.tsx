/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { ReactNode } from "react"
import "./LockedHistory.css"

const ROWS = [60, 72, 50, 80, 64, 58]

/** The history page with placeholders for the map and the list, dimmed under the unlock dialog. */
export function LockedHistory({ accountMenu, children }: { accountMenu: ReactNode; children: ReactNode }) {
  return (
    <>
      <div className="locked-header">
        <h1>History</h1>
        {accountMenu}
      </div>
      <div className="locked-history">
        <div className="locked-placeholder" aria-hidden="true">
          <div className="locked-map" />
          <div className="locked-list">
            <span className="locked-bar" style={{ width: "55%" }} />
            {ROWS.map((width, i) => (
              <span key={i} className="locked-row">
                <span className="locked-dot" />
                <span className="locked-bar" style={{ width: `${width}%` }} />
              </span>
            ))}
          </div>
        </div>
        <div className="locked-overlay">{children}</div>
      </div>
    </>
  )
}
