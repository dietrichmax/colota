/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { useState } from "react"
import { listSessions, signOutSession } from "../../../api.ts"
import { useLoad } from "../../../hooks/useLoad.ts"
import { browserName, browserStatus } from "./accessText.ts"
import { Button } from "../../ui/Button.tsx"
import { ErrorMessage } from "../../ui/ErrorMessage.tsx"
import { BrowserIcon } from "../../ui/icons.tsx"
import { ListRow } from "../../ui/ListRow.tsx"
import { Rows } from "../../ui/Rows.tsx"

type Props = {
  /** Lock now, only for this browser: forgets the kept key on both halves and closes the open history. */
  onLockHere: () => Promise<void>
}

/** Every browser signed in to this account can unlock the history with the password; a kept one even without it. */
export function BrowserList({ onLockHere }: Props) {
  const { data: sessions, failed: loadFailed, reload } = useLoad(listSessions)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState<string | null>(null)

  async function run(work: () => Promise<void>, failure: string) {
    setBusy(true)
    setFailed(null)
    try {
      await work()
    } catch {
      setFailed(failure)
    }
    setBusy(false)
    reload()
  }

  if (loadFailed) {
    return (
      <ErrorMessage>
        Loading your browsers didn't work.{" "}
        <Button variant="plain" onClick={reload}>
          Try again
        </Button>
      </ErrorMessage>
    )
  }
  if (!sessions) return null
  return (
    <>
      <Rows
        label="Browsers that can unlock your history"
        titled
        footer={
          sessions.length > 1 &&
          "Sign out ends that browser's session. A tab of it with the history open locks within a minute."
        }
      >
        {sessions.map((session) => (
          <ListRow
            key={session.id}
            icon={<BrowserIcon />}
            title={browserName(session)}
            status={browserStatus(session)}
            actions={
              session.current ? (
                session.keptUntil && (
                  <Button
                    variant="plain"
                    disabled={busy}
                    aria-label="Lock this browser"
                    onClick={() => run(onLockHere, "Locking didn't work. Try again.")}
                  >
                    Lock now
                  </Button>
                )
              ) : (
                <Button
                  variant="plain"
                  disabled={busy}
                  aria-label={`Sign out ${browserName(session)}`}
                  onClick={() =>
                    run(() => signOutSession(session.id), "Signing that browser out didn't work. Try again.")
                  }
                >
                  Sign out
                </Button>
              )
            }
          />
        ))}
      </Rows>
      {failed && <ErrorMessage>{failed}</ErrorMessage>}
    </>
  )
}
