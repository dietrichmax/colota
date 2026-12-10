/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { ReactNode } from "react"
import type { Me } from "../api.ts"
import { BackLink } from "../components/BackLink.tsx"
import { ChevronRightIcon } from "../components/icons.tsx"
import { Row, Rows } from "../components/Rows.tsx"
import { panelId, tabId, Tabs } from "../components/Tabs.tsx"
import { BackupsTab } from "./BackupsTab.tsx"
import { DevicesTab } from "./DevicesTab.tsx"
import { StorageTab } from "./StorageTab.tsx"
import { TransferTab } from "./TransferTab.tsx"
import { TrashTab } from "./TrashTab.tsx"
import { UsersTab } from "./UsersTab.tsx"
import "./SettingsPage.css"

export type SettingsTab =
  "account" | "devices" | "users" | "backups" | "storage" | "map" | "photos" | "transfer" | "trash"

const TABS: { id: SettingsTab; label: string }[] = [
  { id: "account", label: "Account" },
  { id: "devices", label: "Devices & access" },
  { id: "users", label: "Users" },
  { id: "backups", label: "Backups and updates" },
  { id: "storage", label: "Storage" },
  { id: "map", label: "Map" },
  { id: "photos", label: "Photos" },
  { id: "transfer", label: "Export & import" },
  { id: "trash", label: "Trash" }
]

const itemId = (id: SettingsTab) => `settings-item-${id}`

// The list and the section swap by CSS, so focus moves once the new one shows.
const focusLater = (id: string) => requestAnimationFrame(() => document.getElementById(id)?.focus())

type Props = {
  me: Me
  /** Null until a section is picked: a phone then shows the list of sections, a wider screen Account. */
  tab: SettingsTab | null
  accountMenu: ReactNode
  /** Null while the history is locked. */
  recoveryKey: Uint8Array | null
  onTab: (tab: SettingsTab | null) => void
  onAddPhone: () => void
  onImport: () => void
  onLockHere: () => Promise<void>
  onUnlock: () => void
}

/** Tabs on a wide screen; on a phone a list of the sections, each opening on its own with a way back. */
export function SettingsPage({
  me,
  tab,
  accountMenu,
  recoveryKey,
  onTab,
  onAddPhone,
  onImport,
  onLockHere,
  onUnlock
}: Props) {
  const admin = me.role === "admin"
  const tabs = TABS.filter((entry) => entry.id !== "users" || admin)
  const shown = tabs.find((entry) => entry.id === tab) ?? tabs[0]

  function openSection(id: SettingsTab) {
    onTab(id)
    focusLater("settings-section-title")
  }
  function backToList() {
    onTab(null)
    focusLater(itemId(shown.id))
  }

  return (
    <div className={tab ? "content settings settings-open" : "content settings"}>
      <div className="settings-head">
        <span className="settings-back">
          <BackLink label="Settings" onClick={backToList} />
        </span>
        <div className="settings-title-row">
          <h1 className="settings-title">Settings</h1>
          <h1 className="settings-section-title" id="settings-section-title" tabIndex={-1}>
            {shown.label}
          </h1>
          {accountMenu}
        </div>
      </div>
      <Tabs label="Settings" tabs={tabs} current={shown.id} onChange={onTab} />
      <ul className="settings-list" aria-label="Settings">
        {tabs.map((entry) => (
          <li key={entry.id}>
            <button type="button" id={itemId(entry.id)} onClick={() => openSection(entry.id)}>
              {entry.label}
              <ChevronRightIcon />
            </button>
          </li>
        ))}
      </ul>
      <div className="content settings-panel" role="tabpanel" id={panelId(shown.id)} aria-labelledby={tabId(shown.id)}>
        {shown.id === "account" && (
          <Rows label="Account" titled>
            <Row label="Email">{me.email}</Row>
          </Rows>
        )}
        {shown.id === "devices" && <DevicesTab email={me.email} onAddPhone={onAddPhone} onLockHere={onLockHere} />}
        {shown.id === "users" && <UsersTab email={me.email} />}
        {shown.id === "backups" && <BackupsTab version={me.version} recoveryKey={recoveryKey} onUnlock={onUnlock} />}
        {shown.id === "storage" && <StorageTab />}
        {shown.id === "trash" && <TrashTab email={me.email} />}
        {shown.id === "transfer" && <TransferTab onImport={onImport} />}
        {(shown.id === "map" || shown.id === "photos") && <Later />}
      </div>
    </div>
  )
}

const Later = () => <p className="subtitle">Coming in a later version.</p>
