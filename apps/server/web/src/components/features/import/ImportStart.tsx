/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { Account } from "../../../api.ts"
import { NOT_SET_UP } from "../../../history/unlock.ts"
import { Button } from "../../ui/Button.tsx"
import { Card } from "../../ui/Card.tsx"
import { PasswordForm } from "../../ui/PasswordForm.tsx"

type Props = {
  email: string
  points: number
  /** Null without account keys, undefined while it loads. */
  account: Account | null | undefined
  onAddPhone: () => void
  onStart: (password: string) => Promise<string | null>
}

/** The password that starts a tested import, or what has to happen first. */
export function ImportStart({ email, points, account, onAddPhone, onStart }: Props) {
  return (
    <Card>
      <h2>Import</h2>
      {points === 0 ? (
        <p className="card-text">The file holds no points to import.</p>
      ) : account === null ? (
        <>
          <p className="card-text">
            Pair your phone first. Colota on it creates the key your history is encrypted with.
          </p>
          <div className="actions">
            <Button onClick={onAddPhone}>Add a phone</Button>
          </div>
        </>
      ) : account?.unlockable === false ? (
        <p className="card-text">{NOT_SET_UP}</p>
      ) : (
        <>
          <p className="card-text">
            Your password opens the key this browser encrypts the points with. A point is left out when Colota Server
            already has one at the same second.
          </p>
          <PasswordForm email={email} submit="Start import" busy="Starting…" inline onSubmit={onStart} />
        </>
      )}
    </Card>
  )
}
