/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { type ReactNode, useCallback, useState } from "react"
import type { Me } from "../api/request.ts"
import { AccountSection } from "../components/features/account/AccountSection.tsx"
import { problemsOf } from "../components/features/devices/statusText.ts"
import { focusTitle, type SectionHead, SettingsHead } from "../components/features/settings/SettingsHead.tsx"
import { SECTION_TITLES, settingsItemId, SettingsMenu } from "../components/features/settings/SettingsMenu.tsx"
import { settingsValues } from "../components/features/settings/settingsValues.ts"
import { openStatuses, readable } from "../history/deviceStatus.ts"
import type { HistoryStays } from "../hooks/useHistoryStays.ts"
import { useLoad } from "../hooks/useLoad.ts"
import { useMediaQuery } from "../hooks/useMediaQuery.ts"
import { useSettingsData } from "../hooks/useSettingsData.ts"
import type { SettingsTab } from "../utils/route.ts"
import { settingsGroups } from "../utils/settingsGroups.ts"
import { AddPhonePage } from "./AddPhonePage.tsx"
import { BackupsTab, type StartedRestore } from "./BackupsTab.tsx"
import { HiddenPhotosPage } from "./HiddenPhotosPage.tsx"
import { ImmichTab } from "./ImmichTab.tsx"
import { ImportPage } from "./ImportPage.tsx"
import { LiveLinksTab } from "./LiveLinksTab.tsx"
import { MapTab } from "./MapTab.tsx"
import { PhonesTab } from "./PhonesTab.tsx"
import { PhotosTab } from "./PhotosTab.tsx"
import { StorageTab } from "./StorageTab.tsx"
import { TransferTab } from "./TransferTab.tsx"
import { TrashTab } from "./TrashTab.tsx"
import { UpdatesTab } from "./UpdatesTab.tsx"
import { UsersTab } from "./UsersTab.tsx"
import "./SettingsPage.css"

type Props = {
  me: Me
  /** Null until a section is picked: a phone then shows the menu alone, a wider screen Account beside it. */
  tab: SettingsTab | null
  /** Whether Add a phone is open in Phones. */
  adding: boolean
  /** Whether the import is open in Export & import. */
  importing: boolean
  /** Whether the hidden photos are open in Photos. */
  hiddenPhotos: boolean
  accountMenu: ReactNode
  /** Null while the history is locked. */
  recoveryKey: Uint8Array | null
  /** The whole history's read, which Storage counts the points of. */
  history: { stays: HistoryStays; retry: () => void }
  onTab: (tab: SettingsTab) => void
  /** Back to a section from a page in it, or to the menu, on a phone. */
  onBack: (tab: SettingsTab | null) => void
  onAddPhone: () => void
  onImport: () => void
  onHiddenPhotos: () => void
  onOpenHistory: () => void
  onLockHere: () => Promise<void>
  onUnlock: () => void
  onRenamed: () => void
  /** The email and password changed, which signed this browser in again under `email`. */
  onLoginChanged: (email: string) => Promise<void>
}

/** The menu beside the open section, each at its own address; up to 1000px one of them at a time. */
export function SettingsPage({
  me,
  tab,
  adding,
  importing,
  hiddenPhotos,
  accountMenu,
  recoveryKey,
  history,
  onTab,
  onBack,
  onAddPhone,
  onImport,
  onHiddenPhotos,
  onOpenHistory,
  onLockHere,
  onUnlock,
  onRenamed,
  onLoginChanged
}: Props) {
  const admin = me.role === "admin"
  const narrow = useMediaQuery("(max-width: 1000px)")
  const data = useSettingsData(admin, recoveryKey)
  // Here, so that opening another section meanwhile doesn't forget it.
  const [startedRestore, setStartedRestore] = useState<StartedRestore | null>(null)
  const phones = data.devices.data
  const readStatuses = useCallback(
    () => (recoveryKey && phones ? openStatuses(recoveryKey, phones) : Promise.resolve(null)),
    [recoveryKey, phones]
  )
  const opened = useLoad(readStatuses)
  // A lock hides them at once, before the read that follows it.
  const statuses = { ...opened, data: recoveryKey ? opened.data : null }

  // The address of Photos can be open before the server has said whether there is an Immich.
  const immich = data.immich.data === undefined ? tab === "photos" : data.immich.data !== null
  const groups = settingsGroups(admin, immich)
  const ids = groups.flatMap(({ tabs }) => tabs)
  const shown = ids.find((id) => id === tab) ?? ids[0]
  const photoKey = data.photos.data?.key ? { key: data.photos.data.key, connection: data.photos.data.connection } : null
  const alone = narrow && tab === null

  const values = settingsValues(me, data)
  // Too long beside the row's name on a phone.
  if (narrow) delete values.account
  const phoneProblem = phones?.some((phone) => problemsOf(phone, readable(statuses.data?.get(phone.id))).length > 0)

  const menu = {
    label: "Settings",
    onClick: () => {
      onBack(null)
      // The menu and the section swap on a phone, so focus moves once the new one shows.
      requestAnimationFrame(() => document.getElementById(settingsItemId(shown))?.focus())
    }
  }
  const head: SectionHead = ({ title = SECTION_TITLES[shown], back = narrow ? menu : undefined, action } = {}) => (
    <SettingsHead title={title} back={back} action={action} />
  )

  const backToSection = () => {
    onBack(shown)
    focusTitle()
  }
  const addPhone = () => {
    onAddPhone()
    focusTitle()
  }

  return (
    <div className="settings">
      {(alone || !narrow) && (
        <SettingsMenu
          me={me}
          groups={groups}
          current={alone ? null : shown}
          values={values}
          phoneProblem={phoneProblem ?? false}
          accountMenu={accountMenu}
          onTab={(id) => {
            onTab(id)
            if (narrow) focusTitle()
          }}
        />
      )}
      {!alone && (
        <div className="content settings-panel">
          {shown === "account" && (
            <AccountSection
              me={me}
              head={head}
              onRenamed={onRenamed}
              onLoginChanged={onLoginChanged}
              onLockHere={onLockHere}
            />
          )}
          {shown === "phones" &&
            (adding ? (
              <AddPhonePage email={me.email} head={head} onBack={backToSection} />
            ) : (
              <PhonesTab
                me={me}
                head={head}
                devices={data.devices}
                statuses={statuses}
                recoveryKey={recoveryKey}
                onAddPhone={addPhone}
                onUnlock={onUnlock}
              />
            ))}
          {shown === "live-links" && <LiveLinksTab head={head} links={data.links} />}
          {shown === "photos" &&
            (hiddenPhotos && recoveryKey && photoKey ? (
              <HiddenPhotosPage head={head} source={photoKey} recoveryKey={recoveryKey} onBack={backToSection} />
            ) : (
              <PhotosTab
                head={head}
                immich={data.immich}
                photos={data.photos}
                recoveryKey={recoveryKey}
                onHidden={() => {
                  onHiddenPhotos()
                  focusTitle()
                }}
                onUnlock={onUnlock}
              />
            ))}
          {shown === "storage" && (
            <StorageTab
              head={head}
              storage={data.storage}
              locked={!recoveryKey}
              history={history.stays}
              onRetry={history.retry}
              onUnlock={onUnlock}
            />
          )}
          {shown === "transfer" &&
            (importing ? (
              <ImportPage
                email={me.email}
                head={head}
                onBack={backToSection}
                onAddPhone={addPhone}
                onOpenHistory={onOpenHistory}
              />
            ) : (
              <TransferTab head={head} recoveryKey={recoveryKey} onUnlock={onUnlock} onImport={onImport} />
            ))}
          {shown === "trash" && (
            <TrashTab email={me.email} head={head} trash={data.trash} recoveryKey={recoveryKey} onUnlock={onUnlock} />
          )}
          {shown === "users" && <UsersTab email={me.email} head={head} users={data.users} storage={data.storage} />}
          {shown === "map" && <MapTab head={head} map={data.map} />}
          {shown === "immich" && <ImmichTab head={head} immich={data.immich} />}
          {shown === "backups" && (
            <BackupsTab
              email={me.email}
              head={head}
              backups={data.backups}
              storage={data.storage}
              started={startedRestore}
              onStarted={setStartedRestore}
              onRestored={() => Object.values(data).forEach(({ reload }) => reload())}
            />
          )}
          {shown === "updates" && (
            <UpdatesTab version={me.version} head={head} backups={data.backups} updates={data.updates} />
          )}
        </div>
      )}
    </div>
  )
}
