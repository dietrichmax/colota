/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { HTMLAttributes } from "react"
import "./Card.css"

export function Card(props: Omit<HTMLAttributes<HTMLElement>, "className">) {
  return <section className="card" {...props} />
}
