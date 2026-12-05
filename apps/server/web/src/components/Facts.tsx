/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { ReactNode } from "react"
import { CheckIcon } from "./icons.tsx"
import "./Facts.css"

export function Facts({ children }: { children: ReactNode[] }) {
  return (
    <ul className="facts" role="list">
      {children.map((fact, index) => (
        <li key={index}>
          <CheckIcon />
          <span>{fact}</span>
        </li>
      ))}
    </ul>
  )
}
