/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { Backups } from "../api/backups.ts"
import { setUpdateCheck, type Updates } from "../api/updates.ts"
import { rowWhenText, newestBackup, whenText } from "../components/features/backups/backupText.ts"
import type { SectionHead } from "../components/features/settings/SettingsHead.tsx"
import { ErrorMessage } from "../components/ui/ErrorMessage.tsx"
import { Row, Rows } from "../components/ui/Rows.tsx"
import { SavingSwitch } from "../components/ui/SavingSwitch.tsx"
import { type Load, useFresh } from "../hooks/useLoad.ts"
import { monthDate, today } from "../utils/dates.ts"
import { sizeText } from "../utils/sizeText.ts"

const RELEASE_NOTES = "https://colota.app/server-releases/"
const HOW_TO_UPDATE = "https://colota.app/docs/integrations/colota-server-reference/#updates"

const ABOUT_CHECK =
  "The server asks colota.app once a day for the newest version. GitHub hosts colota.app and sees the server's address, nothing about you or your history."

type Props = { version: string; head: SectionHead; backups: Load<Backups | null>; updates: Load<Updates | null> }

/** A newer version or the one that runs, and the server's own numbers, which come with the backups. */
export function UpdatesTab({ version, head, backups, updates }: Props) {
  useFresh(backups)
  useFresh(updates)
  const { data } = backups
  const check = updates.data
  const newest = check?.newest
  const lastBackup = newestBackup(data?.files ?? [])
  const update = data?.files.find(
    (file) => "kind" in file && file.kind === "before-update" && file.updateTo === version
  )

  return (
    <>
      {head({
        action: newest && (
          <a className="button plain" href={RELEASE_NOTES} target="_blank" rel="noreferrer">
            Release notes
          </a>
        )
      })}
      <div>
        <h2 className="settings-lead">
          {newest ? `Version ${newest.version} is out` : `Version ${version} is running`}
        </h2>
        {newest && (
          <p className="settings-text">
            It came out on {monthDate(newest.date, today())}. This server runs {version}.
          </p>
        )}
      </div>
      {(check?.checkedAt || lastBackup) && (
        <Rows label="Last check and backup">
          {check?.checkedAt && <Row label="Last checked">{rowWhenText(check.checkedAt)}</Row>}
          {lastBackup && <Row label="Last backup">{rowWhenText(lastBackup.createdAt)}</Row>}
        </Rows>
      )}
      {newest && (
        <section className="rows-section">
          <h2>New in {newest.version}</h2>
          <p className="settings-text">{newest.text}</p>
          <div className="actions">
            <a className="button plain" href={HOW_TO_UPDATE} target="_blank" rel="noreferrer">
              How to update
            </a>
          </div>
        </section>
      )}
      {data && (
        <Rows label="This server" titled>
          {update && <Row label="Updated">{whenText(update.createdAt)}</Row>}
          {update && <Row label="Backup before the update">{sizeText(update.bytes)}</Row>}
          <Row label="Running since">{whenText(data.server.startedAt)}</Row>
          <Row label="Memory">{sizeText(data.server.memory)}</Row>
          <Row label="Database">{sizeText(data.server.database)}</Row>
        </Rows>
      )}
      {backups.failed && (
        <ErrorMessage onRetry={backups.reload}>Loading the server's numbers didn't work.</ErrorMessage>
      )}
      {check && (
        <Rows label="Update check">
          <SavingSwitch
            label="Check for new versions"
            hint={ABOUT_CHECK}
            on={check.on}
            save={setUpdateCheck}
            onSaved={updates.reload}
          />
        </Rows>
      )}
      {updates.failed && <ErrorMessage onRetry={updates.reload}>Loading the update check didn't work.</ErrorMessage>}
    </>
  )
}
