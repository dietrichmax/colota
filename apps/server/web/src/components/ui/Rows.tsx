/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { type ReactNode, useId } from "react"
import "./Rows.css"

type Props = {
  label: string
  titled?: boolean
  action?: ReactNode
  /** What the rows are about, over them. */
  text?: string
  footer?: ReactNode
  children: ReactNode
}

/** Rows under each other; `titled` shows the label above it as a section title, with `action` beside it. `footer` is a note under it. */
export function Rows({ label, titled, action, text, footer, children }: Props) {
  const id = useId()
  return (
    <section className="rows-section" aria-label={titled ? undefined : label} aria-labelledby={titled ? id : undefined}>
      {titled && (
        <div className="rows-head">
          <h2 id={id}>{label}</h2>
          {action}
        </div>
      )}
      {text && <p className="rows-text">{text}</p>}
      <div>{children}</div>
      {footer && <p className="rows-footer">{footer}</p>}
    </section>
  )
}

/** `warning` colours the whole row, for a count that needs a look. */
export function Row({ label, warning, children }: { label: string; warning?: boolean; children?: ReactNode }) {
  return (
    <div className={warning ? "row warning" : "row"}>
      <span className="row-label">{label}</span>
      {children}
    </div>
  )
}
