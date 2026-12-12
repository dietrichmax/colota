/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { HTMLAttributes } from "react"
import "./Card.css"

type Props = Omit<HTMLAttributes<HTMLElement>, "className"> & {
  tight?: boolean
  /** On `well` instead of `card`, for a note that stands apart from the form around it. */
  well?: boolean
}

export function Card({ tight, well, ...props }: Props) {
  return <section className={["card", tight && "tight", well && "well"].filter(Boolean).join(" ")} {...props} />
}
