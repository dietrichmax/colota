/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { type ReactNode, useState } from "react"
import type { Me } from "../api.ts"
import { AccountSection } from "../components/features/account/AccountSection.tsx"
import { BackLink } from "../components/ui/BackLink.tsx"
import {
  BackupIcon,
  InfoIcon,
  MapIcon,
  PhoneIcon,
  StorageIcon,
  TransferIcon,
  TrashIcon,
  UserIcon,
  UsersIcon
} from "../components/ui/icons.tsx"
import { PickRow } from "../components/ui/PickList.tsx"
import { Rows } from "../components/ui/Rows.tsx"
import { routeHash, type SettingsTab } from "../utils/route.ts"
import { settingsGroups } from "../utils/settingsGroups.ts"
import type { HistoryStays } from "../hooks/useHistoryStays.ts"
import { useMediaQuery } from "../hooks/useMediaQuery.ts"
import { BackupsTab } from "./BackupsTab.tsx"
import { DevicesTab } from "./DevicesTab.tsx"
import { MapTab } from "./MapTab.tsx"
import { StorageTab } from "./StorageTab.tsx"
import { TransferTab } from "./TransferTab.tsx"
import { TrashTab } from "./TrashTab.tsx"
import { UsersTab } from "./UsersTab.tsx"
import "./SettingsPage.css"

type Section = { label: string; sub: (me: Me) => string; icon: ReactNode }

const SECTIONS: Record<SettingsTab, Section> = {
  account: { label: "Account", sub: (me) => me.email, icon: <UserIcon /> },
  devices: { label: "Devices & access", sub: () => "Phones, live links, browsers", icon: <PhoneIcon /> },
  users: { label: "Users", sub: () => "People on this server", icon: <UsersIcon /> },
  backups: { label: "Backups and updates", sub: (me) => `Version ${me.version}`, icon: <BackupIcon /> },
  storage: { label: "Storage", sub: () => "Space your history uses", icon: <StorageIcon /> },
  map: { label: "Map", sub: () => "Basemap and layers", icon: <MapIcon /> },
  transfer: { label: "Export & import", sub: () => "GeoJSON, GPX, KML, CSV", icon: <TransferIcon /> },
  trash: { label: "Trash", sub: () => "Days you moved there", icon: <TrashIcon /> }
}

const SERVER_VERSION: Section = { ...SECTIONS.backups, label: "Server version", icon: <InfoIcon /> }

const itemId = (id: SettingsTab) => `settings-item-${id}`

// The list and the section swap by CSS on a phone, so focus moves once the new one shows.
const focusLater = (id: string) => requestAnimationFrame(() => document.getElementById(id)?.focus())

type Props = {
  me: Me
  /** Null until a section is picked: a phone then shows the list of sections, a wider screen Account. */
  tab: SettingsTab | null
  accountMenu: ReactNode
  /** Null while the history is locked. */
  recoveryKey: Uint8Array | null
  /** The whole history's read, which Storage counts the points of. */
  history: { stays: HistoryStays; retry: () => void }
  onTab: (tab: SettingsTab) => void
  /** Back from a section to the list, on a phone. */
  onBack: () => void
  onAddPhone: () => void
  onImport: () => void
  onLockHere: () => Promise<void>
  onUnlock: () => void
  onSignedOut: () => void
  onRenamed: () => void
  /** The email and password changed, which signed this browser in again under `email`. */
  onLoginChanged: (email: string) => Promise<void>
}

/** The sections as a list beside the open one, each at its own address; on a phone the list, then one section. */
export function SettingsPage({
  me,
  tab,
  accountMenu,
  recoveryKey,
  history,
  onTab,
  onBack,
  onAddPhone,
  onImport,
  onLockHere,
  onUnlock,
  onSignedOut,
  onRenamed,
  onLoginChanged
}: Props) {
  const admin = me.role === "admin"
  const [mapTitle, setMapTitle] = useState<string | null>(null)
  const groups = settingsGroups(admin)
  const ids = groups.flatMap(({ tabs }) => tabs)
  const shown = ids.find((id) => id === tab) ?? ids[0]
  const narrow = useMediaQuery("(max-width: 1000px)")
  // A phone shows the list alone until a section is picked, so no row is the open one there.
  const current = tab || !narrow ? shown : null
  const sectionOf = (id: SettingsTab) => (id === "backups" && !admin ? SERVER_VERSION : SECTIONS[id])

  function backToList() {
    onBack()
    focusLater(itemId(shown))
  }

  return (
    <div className={tab ? "settings settings-open" : "settings"}>
      <div className="settings-head">
        <span className="settings-back">
          <BackLink label="Settings" onClick={backToList} />
        </span>
        <div className="settings-title-row">
          <h1 className="settings-title">Settings</h1>
          <h1 className="settings-section-title" id="settings-section-title" tabIndex={-1}>
            {mapTitle ?? sectionOf(shown).label}
          </h1>
          {accountMenu}
        </div>
      </div>
      <nav className="settings-nav" aria-label="Settings">
        {groups.map(({ label: group, titled, tabs }) => (
          <Rows key={group} label={group} titled={titled} bare>
            <ul className="pick-list settings-list">
              {tabs.map((id) => {
                const { label, sub, icon } = sectionOf(id)
                return (
                  <li key={id}>
                    <a
                      className="pick-row"
                      href={routeHash({ page: "settings", tab: id })}
                      id={itemId(id)}
                      aria-current={id === current ? "page" : undefined}
                      onClick={(event) => {
                        if (event.ctrlKey || event.metaKey || event.shiftKey) return
                        event.preventDefault()
                        onTab(id)
                        if (narrow) focusLater("settings-section-title")
                      }}
                    >
                      <PickRow icon={icon} label={label} sub={sub(me)} />
                    </a>
                  </li>
                )
              })}
            </ul>
          </Rows>
        ))}
      </nav>
      <div className="content settings-panel">
        {shown === "account" && (
          <AccountSection me={me} onRenamed={onRenamed} onLoginChanged={onLoginChanged} onSignedOut={onSignedOut} />
        )}
        {shown === "devices" && (
          <DevicesTab
            email={me.email}
            sendsMail={me.sendsMail}
            version={me.version}
            recoveryKey={recoveryKey}
            onAddPhone={onAddPhone}
            onLockHere={onLockHere}
            onUnlock={onUnlock}
          />
        )}
        {shown === "users" && <UsersTab email={me.email} />}
        {shown === "backups" && <BackupsTab me={me} onSignedOut={onSignedOut} />}
        {shown === "storage" && (
          <StorageTab locked={!recoveryKey} history={history.stays} onRetry={history.retry} onUnlock={onUnlock} />
        )}
        {shown === "map" && <MapTab onTitle={setMapTitle} onSignedOut={onSignedOut} />}
        {shown === "trash" && <TrashTab email={me.email} />}
        {shown === "transfer" && <TransferTab recoveryKey={recoveryKey} onUnlock={onUnlock} onImport={onImport} />}
      </div>
    </div>
  )
}
