/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { ReactNode } from "react"
import { type Page, routeHash } from "../../utils/route.ts"
import { PlacesIcon, SettingsIcon, TrackMark } from "./icons.tsx"
import { Logo } from "./Logo.tsx"
import "./NavRail.css"

type Props = {
  page: Page
  /** At the rail's end; false on a phone, where each page shows it beside its title. */
  accountMenu: ReactNode
}

type ItemProps = { icon: ReactNode; label: string; current: boolean; to: Page }

function Item({ icon, label, current, to }: ItemProps) {
  return (
    <a
      className="pressable rail-item"
      href={routeHash({ page: to, tab: null })}
      aria-current={current ? "page" : undefined}
    >
      {icon}
      {label}
    </a>
  )
}

/** The signed-in navigation: a rail on the left, a bar at the bottom on a phone. */
export function NavRail({ page, accountMenu }: Props) {
  const history = page === "history" || page === "trip"
  return (
    <nav className="rail" aria-label="Main">
      <span className="rail-logo" title="Colota Server">
        <Logo />
      </span>
      <Item icon={<TrackMark />} label="History" current={history} to="history" />
      <Item icon={<PlacesIcon />} label="Places" current={page === "places"} to="places" />
      <Item icon={<SettingsIcon />} label="Settings" current={!history && page !== "places"} to="settings" />
      {accountMenu}
    </nav>
  )
}
