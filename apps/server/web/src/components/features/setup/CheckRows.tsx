/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { CheckIcon, WarningIcon } from "../../ui/icons.tsx"
import { Row, Rows } from "../../ui/Rows.tsx"
import "./CheckRows.css"

export type Check = { label: string; value: string; ok?: boolean }

export function CheckRows({ label, checks }: { label: string; checks: Check[] }) {
  return (
    <Rows label={label}>
      {checks.map((check) => (
        <Row key={check.label} label={check.label}>
          <span className={check.ok === undefined ? "check-value" : check.ok ? "check-value ok" : "check-value warn"}>
            {check.ok === true && <CheckIcon />}
            {check.ok === false && <WarningIcon />}
            {check.value}
          </span>
        </Row>
      ))}
    </Rows>
  )
}
