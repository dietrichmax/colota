/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { useState } from "react"
import { endLiveLink, type LiveLinkRow } from "../api/devices.ts"
import type { SectionHead } from "../components/features/settings/SettingsHead.tsx"
import { Button } from "../components/ui/Button.tsx"
import { ErrorMessage } from "../components/ui/ErrorMessage.tsx"
import { ListRow } from "../components/ui/ListRow.tsx"
import { Row, Rows } from "../components/ui/Rows.tsx"
import { type Load, useFresh } from "../hooks/useLoad.ts"
import { endTime } from "../live/liveText.ts"
import { ago } from "../utils/dates.ts"

type Props = { head: SectionHead; links: Load<LiveLinkRow[]> }

/** The running live links of the user's phones; the app creates them, and either side can end one. */
export function LiveLinksTab({ head, links }: Props) {
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  useFresh(links)

  async function end(id: string) {
    setBusy(true)
    setFailed(false)
    try {
      await endLiveLink(id)
    } catch {
      setFailed(true)
    }
    setBusy(false)
    links.reload()
  }

  const now = Date.now()
  return (
    <>
      {head()}
      {links.failed && <ErrorMessage onRetry={links.reload}>Loading your live links didn't work.</ErrorMessage>}
      {links.data && !links.failed && (
        <Rows
          label="Live links"
          text="Anyone with a live link sees where your phone is until the link ends. You create one in the Colota app."
        >
          {links.data.length === 0 && <Row label="No live link is running." />}
          {links.data.map((link) => {
            const status = `Started ${ago(link.createdAt, now)}, runs until ${endTime(link.endsAt, now)}`
            return (
              <ListRow
                key={link.id}
                title={link.device}
                status={status}
                actions={
                  <Button
                    variant="plain"
                    disabled={busy}
                    aria-label={`End the live link of ${link.device}, ${status}`}
                    onClick={() => end(link.id)}
                  >
                    End link
                  </Button>
                }
              />
            )
          })}
        </Rows>
      )}
      {failed && <ErrorMessage>Ending the link didn't work. Try again.</ErrorMessage>}
    </>
  )
}
