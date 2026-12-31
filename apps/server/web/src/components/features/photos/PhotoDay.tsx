/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { ReactNode } from "react"
import "./PhotoDay.css"

/** The photos of a day under its date, with a `detail` beside it, such as when the visit was. */
export function PhotoDay({ day, detail, children }: { day: string; detail?: string | null; children: ReactNode }) {
  return (
    <section className="photo-day" aria-label={detail ? `${day}, ${detail}` : day}>
      <h3>
        {day} {detail && <span>{detail}</span>}
      </h3>
      {children}
    </section>
  )
}
