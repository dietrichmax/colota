/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { Logo } from "./Logo.tsx"
import "./Header.css"

export function Header({ title = "Colota Server" }: { title?: string }) {
  return (
    <header className="header">
      <Logo />
      <span className="header-title">{title}</span>
    </header>
  )
}
