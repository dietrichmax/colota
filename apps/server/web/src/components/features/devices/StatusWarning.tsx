/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { useId } from "react"
import type { Problem } from "./statusText.ts"
import { WarningIcon } from "../../ui/icons.tsx"
import "./StatusWarning.css"

/** One thing that keeps the phone from tracking, with the docs page that fixes it where there is one. */
export function StatusWarning({ problem, primary }: { problem: Problem; primary: boolean }) {
  const titleId = useId()
  return (
    <div className="status-warning">
      <WarningIcon />
      <div>
        <h3 id={titleId} className="status-warning-title">
          {problem.title}
        </h3>
        <p className="status-warning-text">{problem.text}</p>
      </div>
      {problem.fix && (
        <div className="actions">
          <a
            className={`button ${primary ? "primary" : "plain"}`}
            href={problem.fix}
            target="_blank"
            rel="noreferrer"
            aria-describedby={titleId}
          >
            How to fix
          </a>
        </div>
      )}
    </div>
  )
}
