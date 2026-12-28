/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { CheckResult } from "../../../utils/setupChecks.ts"
import { CopyBox } from "../../ui/CopyBox.tsx"
import { CircleCheckIcon, CircleXIcon, InfoIcon } from "../../ui/icons.tsx"
import "./CheckResults.css"

/** Checks with what they found: beside the title when all is well, under it with the fix when not. */
export function CheckResults({ label, checks }: { label: string; checks: CheckResult[] }) {
  return (
    <ul className="check-results" aria-label={label} role="list">
      {checks.map((check) => (
        <li key={check.title} className={check.ok === undefined ? "check" : check.ok ? "check ok" : "check failed"}>
          {check.ok ? <CircleCheckIcon /> : check.ok === false ? <CircleXIcon /> : <InfoIcon />}
          {check.ok || "off" in check ? (
            <>
              <span>{check.title}</span>
              <span className="check-value">{check.detail}</span>
            </>
          ) : (
            <div className="check-text">
              <span className="check-title">{check.title}</span>
              <p className="side-note">
                {check.detail} {check.fix?.text}
              </p>
              {check.fix && <CopyBox text={check.fix.code} />}
            </div>
          )}
        </li>
      ))}
    </ul>
  )
}
