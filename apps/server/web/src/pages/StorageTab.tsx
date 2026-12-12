/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { readStorage } from "../api.ts"
import { Bar } from "../components/ui/Bar.tsx"
import { Button } from "../components/ui/Button.tsx"
import { ErrorMessage } from "../components/ui/ErrorMessage.tsx"
import { Row, Rows } from "../components/ui/Rows.tsx"
import { sizeText } from "../utils/sizeText.ts"
import { useLoad } from "../hooks/useLoad.ts"
import "./StorageTab.css"

/** From here the bar warns that uploads stop soon. */
const NEARLY_FULL = 0.9

export function StorageTab() {
  const { data, failed, reload } = useLoad(readStorage)

  if (failed) {
    return (
      <ErrorMessage>
        Loading the storage didn't work.{" "}
        <Button variant="plain" onClick={reload}>
          Try again
        </Button>
      </ErrorMessage>
    )
  }
  if (!data) return null
  const { used, days, limit, household } = data
  const share = limit ? Math.min(used / limit, 1) : null
  const nearlyFull = share !== null && share >= NEARLY_FULL

  return (
    <>
      <Rows
        label="Your history"
        titled
        footer={
          nearlyFull && "When it's full, your phone keeps new points and tries again once a day until there is room."
        }
      >
        <Row label="Used">{limit ? `${sizeText(used)} of ${sizeText(limit)}` : sizeText(used)}</Row>
        {share !== null && (
          <div className="usage-bar">
            <Bar share={share} full={nearlyFull} />
          </div>
        )}
        {!limit && <Row label="Limit">None</Row>}
        <Row label="Days with history">{days.toLocaleString()}</Row>
      </Rows>
      {household && (
        <Rows
          label="Household"
          titled
          footer="The database also holds accounts and sessions, and PostgreSQL's own files."
        >
          {household.users.map((user) => (
            <Row key={user.id} label={user.name}>
              {sizeText(user.used)}
            </Row>
          ))}
          <Row label="Database">{sizeText(household.database)}</Row>
        </Rows>
      )}
    </>
  )
}
