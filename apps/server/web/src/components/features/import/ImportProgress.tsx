/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { ReactNode } from "react"
import { Bar } from "../../ui/Bar.tsx"
import { Card } from "../../ui/Card.tsx"

type Props = {
  /** The title from the percentage, as "Importing, 60%". */
  title: (percent: string) => string
  /** From 0 to 1. */
  share: number
  children: ReactNode
}

/** How far a test run or an import got: a title over a bar, and under it what is going on and what can be done. */
export function ImportProgress({ title, share, children }: Props) {
  return (
    <Card>
      <div className="form-stack">
        <h2 className="settings-lead">{title(`${Math.floor(share * 100)}%`)}</h2>
        <Bar share={share} />
      </div>
      {children}
    </Card>
  )
}
