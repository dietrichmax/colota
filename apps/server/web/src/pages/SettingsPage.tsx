/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { Me } from "../api.ts"
import { PageHeading } from "../components/PageHeading.tsx"
import { Row, Rows } from "../components/Rows.tsx"
import { panelId, tabId, Tabs } from "../components/Tabs.tsx"
import { DevicesTab } from "./DevicesTab.tsx"
import { UsersTab } from "./UsersTab.tsx"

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

type Props = {
  me: Me
  tab: SettingsTab
  onTab: (tab: SettingsTab) => void
  onAddPhone: () => void
  onLockHere: () => Promise<void>
}

export function SettingsPage({ me, tab, onTab, onAddPhone, onLockHere }: Props) {
  const admin = me.role === "admin"
  const tabs = TABS.filter((entry) => entry.id !== "users" || admin)
  const shown = tabs.some((entry) => entry.id === tab) ? tab : "account"

  return (
    <>
      <PageHeading title="Settings" />
      <Tabs label="Settings" tabs={tabs} current={shown} onChange={onTab} />
      <div className="content" role="tabpanel" id={panelId(shown)} aria-labelledby={tabId(shown)}>
        {shown === "account" && (
          <Rows label="Account" titled>
            <Row label="Email">{me.email}</Row>
          </Rows>
        )}
        {shown === "devices" && <DevicesTab email={me.email} onAddPhone={onAddPhone} onLockHere={onLockHere} />}
        {shown === "users" && <UsersTab email={me.email} />}
        {shown === "backups" && (
          <>
            <Rows label="This server" titled>
              <Row label="Version">{me.version}</Row>
            </Rows>
            <Later />
          </>
        )}
        {(shown === "storage" ||
          shown === "map" ||
          shown === "photos" ||
          shown === "transfer" ||
          shown === "trash") && <Later />}
      </div>
    </>
  )
}

const Later = () => <p className="subtitle">Coming in a later version.</p>
