/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { ReactNode } from "react"
import { Logo } from "./Logo.tsx"
import "./Header.css"

/** Logo and name over a page of one column; `children` is the account menu on a phone. */
export function Header({ children }: { children?: ReactNode }) {
  return (
    <header className="header">
      <Logo />
      <span className="header-title">Colota Server</span>
      {children}
    </header>
  )
}
