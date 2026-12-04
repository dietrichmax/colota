/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { CheckIcon, WarningIcon } from "./icons.tsx"
import "./CheckRows.css"

export type Check = { label: string; value: string; ok: boolean }

export function CheckRows({ label, checks }: { label: string; checks: Check[] }) {
  return (
    <section className="check-rows" aria-label={label}>
      {checks.map((check) => (
        <div key={check.label} className="check-row">
          <span className="check-label">{check.label}</span>
          <span className={check.ok ? "check-value ok" : "check-value warn"}>
            {check.ok ? <CheckIcon /> : <WarningIcon />}
            {check.value}
          </span>
        </div>
      ))}
    </section>
  )
}
