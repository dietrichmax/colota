/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { HTMLAttributes } from "react"
import "./Card.css"

type Props = Omit<HTMLAttributes<HTMLElement>, "className"> & {
  tight?: boolean
}

export function Card({ tight, ...props }: Props) {
  return <section className={tight ? "card tight" : "card"} {...props} />
}
