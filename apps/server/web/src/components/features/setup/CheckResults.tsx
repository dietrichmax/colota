/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { CheckResult } from "../../../utils/setupChecks.ts"
import { CheckIcon, WarningIcon } from "../../ui/icons.tsx"
import "./CheckResults.css"

/** Checks with what they found, each failed one with its fix when there is one. */
export function CheckResults({ label, checks }: { label: string; checks: CheckResult[] }) {
  return (
    <ul className="check-results" aria-label={label} role="list">
      {checks.map((check) => (
        <li key={check.title} className={check.ok === undefined ? "check" : check.ok ? "check ok" : "check warn"}>
          <span className="check-icon">
            {check.ok === true && <CheckIcon size={20} />}
            {check.ok === false && <WarningIcon size={20} />}
          </span>
          <div className="check-text">
            <span className="check-title">{check.title}</span>
            <span className="check-detail">{check.detail}</span>
            {check.fix && (
              <>
                <span className="check-detail">{check.fix.text}</span>
                <pre className="check-fix">
                  <code>{check.fix.code}</code>
                </pre>
              </>
            )}
          </div>
        </li>
      ))}
    </ul>
  )
}
