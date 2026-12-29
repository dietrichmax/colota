/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { ReactNode } from "react"
import type { Me } from "../../../api/request.ts"
import { opensElsewhere, routeHash, type SettingsTab } from "../../../utils/route.ts"
import type { SettingsGroup } from "../../../utils/settingsGroups.ts"
import { ChevronRightIcon, WarningIcon } from "../../ui/icons.tsx"
import "./SettingsMenu.css"

export const SECTION_TITLES: Record<SettingsTab, string> = {
  account: "Account",
  phones: "Phones",
  "live-links": "Live links",
  photos: "Photos",
  storage: "Storage",
  transfer: "Export & import",
  trash: "Trash",
  users: "Users",
  map: "Map",
  immich: "Immich",
  backups: "Backups",
  updates: "Updates"
}

export const settingsItemId = (tab: SettingsTab) => `settings-item-${tab}`

type Props = {
  me: Me
  groups: SettingsGroup[]
  /** The section open beside the menu, null where the menu stands alone. */
  current: SettingsTab | null
  values: Partial<Record<SettingsTab, string>>
  /** Whether a phone has a problem. */
  phoneProblem: boolean
  /** Beside the title where the menu stands alone. */
  accountMenu: ReactNode
  onTab: (tab: SettingsTab) => void
}

/** The sections, each with its current value. */
export function SettingsMenu({ me, groups, current, values, phoneProblem, accountMenu, onTab }: Props) {
  const admin = me.role === "admin"
  const alone = current === null
  // Alone it is the page; beside a section that one has the page's title.
  const [Title, Group] = alone ? (["h1", "h2"] as const) : (["h2", "h3"] as const)
  return (
    <nav className="settings-menu" aria-label="Settings">
      <div className="settings-menu-title">
        <Title>Settings</Title>
        {accountMenu}
      </div>
      {groups.map(({ label, tabs }) => (
        <div key={label}>
          <Group className="settings-menu-group">{label}</Group>
          <ul className="settings-menu-list">
            {tabs.map((tab) => (
              <li key={tab}>
                <a
                  className="pressable settings-menu-item"
                  href={routeHash({ page: "settings", tab })}
                  id={settingsItemId(tab)}
                  aria-current={tab === current ? "page" : undefined}
                  onClick={(event) => {
                    if (opensElsewhere(event)) return
                    event.preventDefault()
                    onTab(tab)
                  }}
                >
                  <span className="settings-menu-label">{SECTION_TITLES[tab]}</span>
                  {tab === "phones" && phoneProblem && (
                    <span className="settings-menu-warning">
                      <WarningIcon />
                      <span className="visually-hidden">Needs a look</span>
                    </span>
                  )}
                  <span className="settings-menu-value">{values[tab]}</span>
                  {alone && <ChevronRightIcon />}
                </a>
              </li>
            ))}
          </ul>
        </div>
      ))}
      {!admin && <p className="settings-menu-version">Colota Server {me.version}</p>}
    </nav>
  )
}
