/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { type ReactNode, useId } from "react"
import { WarningIcon } from "./icons.tsx"
import "./Warning.css"

type Props = {
  title: string
  children: ReactNode
  /** The docs page that solves it. */
  fix?: string
  /** Only the first warning's link is a filled button. */
  primary?: boolean
}

/** Something that needs a look, with the page that helps where there is one. */
export function Warning({ title, children, fix, primary }: Props) {
  const titleId = useId()
  return (
    <div className="warning-box">
      <WarningIcon size={24} />
      <div className="warning-box-text">
        <h3 id={titleId}>{title}</h3>
        <p>{children}</p>
      </div>
      {fix && (
        <a
          className={`button ${primary ? "primary" : "plain"}`}
          href={fix}
          target="_blank"
          rel="noreferrer"
          aria-describedby={titleId}
        >
          How to fix
        </a>
      )}
    </div>
  )
}
