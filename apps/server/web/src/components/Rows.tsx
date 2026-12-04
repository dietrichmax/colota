/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { type ReactNode, useId } from "react"
import "./Rows.css"

/** A card of rows; `titled` shows the label as its heading. */
export function Rows({ label, titled, children }: { label: string; titled?: boolean; children: ReactNode }) {
  const id = useId()
  return (
    <section className="rows" aria-label={titled ? undefined : label} aria-labelledby={titled ? id : undefined}>
      {titled && (
        <h2 id={id} className="rows-title">
          {label}
        </h2>
      )}
      {children}
    </section>
  )
}

export function Row({ label, children }: { label: string; children?: ReactNode }) {
  return (
    <div className="row">
      <span className="row-label">{label}</span>
      {children}
    </div>
  )
}
