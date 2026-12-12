/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { useState } from "react"
import { endLiveLink, listLiveLinks } from "../../../api.ts"
import { endTime } from "../../../live/liveText.ts"
import { useLoad } from "../../../hooks/useLoad.ts"
import { Button } from "../../ui/Button.tsx"
import { ago } from "../../../utils/dates.ts"
import { ErrorMessage } from "../../ui/ErrorMessage.tsx"
import { ShareIcon } from "../../ui/icons.tsx"
import { ListRow } from "../../ui/ListRow.tsx"
import { Row, Rows } from "../../ui/Rows.tsx"

/** The running live links of the user's phones; the app creates them, and either side can end one. */
export function LiveLinkList() {
  const { data: links, failed: loadFailed, reload } = useLoad(listLiveLinks)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)

  async function end(id: string) {
    setBusy(true)
    setFailed(false)
    try {
      await endLiveLink(id)
    } catch {
      setFailed(true)
    }
    setBusy(false)
    reload()
  }

  if (loadFailed) {
    return (
      <ErrorMessage>
        Loading your live links didn't work.{" "}
        <Button variant="plain" onClick={reload}>
          Try again
        </Button>
      </ErrorMessage>
    )
  }
  if (!links) return null
  const now = Date.now()
  return (
    <>
      <Rows
        label="Live links"
        titled
        footer="A live link shows your phone's location to anyone who has it, from when it was created until it ends. Create one in the Colota app."
      >
        {links.length === 0 && <Row label="No live link is running." />}
        {links.map((link) => {
          const status = `Started ${ago(link.createdAt, now)} · until ${endTime(link.endsAt, now)}`
          return (
            <ListRow
              key={link.id}
              icon={<ShareIcon />}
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
      {failed && <ErrorMessage>Ending the link didn't work. Try again.</ErrorMessage>}
    </>
  )
}
