/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { ReactNode } from "react"
import { HistoryIcon, LockIcon, SettingsIcon, SignOutIcon, UsersIcon } from "./icons.tsx"
import { Logo } from "./Logo.tsx"
import "./NavRail.css"

export type Page = "history" | "users" | "settings"

type Props = {
  page: Page
  admin: boolean
  onOpen: (page: Page) => void
  /** Only while the history is unlocked. */
  onLock?: () => void
  onSignOut: () => void
}

type ItemProps = { icon: ReactNode; label: string; current?: boolean; onClick: () => void }

function Item({ icon, label, current, onClick }: ItemProps) {
  return (
    <button type="button" className="rail-item" aria-current={current ? "page" : undefined} onClick={onClick}>
      <span className="rail-icon">{icon}</span>
      {label}
    </button>
  )
}

/** The signed-in navigation: a rail on the left, a bar at the bottom on a phone. */
export function NavRail({ page, admin, onOpen, onLock, onSignOut }: Props) {
  return (
    <nav className="rail" aria-label="Main">
      <span className="rail-logo" title="Colota Server">
        <Logo />
      </span>
      <Item icon={<HistoryIcon />} label="History" current={page === "history"} onClick={() => onOpen("history")} />
      {admin && <Item icon={<UsersIcon />} label="Users" current={page === "users"} onClick={() => onOpen("users")} />}
      <Item icon={<SettingsIcon />} label="Settings" current={page === "settings"} onClick={() => onOpen("settings")} />
      <span className="rail-gap" />
      {onLock && <Item icon={<LockIcon />} label="Lock" onClick={onLock} />}
      <Item icon={<SignOutIcon />} label="Sign out" onClick={onSignOut} />
    </nav>
  )
}
