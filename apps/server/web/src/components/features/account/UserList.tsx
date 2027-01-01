/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { useState } from "react"
import type { Usage } from "../../../api/history.ts"
import { createPasswordReset, type User } from "../../../api/users.ts"
import { errorMessage } from "../../../utils/refusedMessage.ts"
import { sizeText } from "../../../utils/sizeText.ts"
import { Button } from "../../ui/Button.tsx"
import { ConfirmDialog } from "../../ui/ConfirmDialog.tsx"
import { ListRow } from "../../ui/ListRow.tsx"
import { Rows } from "../../ui/Rows.tsx"

type Props = {
  email: string
  users: User[]
  /** What each user's history takes, once it is known. */
  usage: Usage[] | undefined
  onCreated: (user: User, token: string) => void
}

export function UserList({ email, users, usage, onCreated }: Props) {
  const [resetting, setResetting] = useState<User | null>(null)

  return (
    <Rows label="Users">
      {users.map((user) => {
        const used = usage?.find(({ id }) => id === user.id)?.used
        return (
          <ListRow
            key={user.id}
            title={user.name}
            status={user.role === "admin" ? `${user.email}, admin` : user.email}
            side={used === undefined ? undefined : sizeText(used)}
            actions={
              user.email !== email && (
                <Button
                  variant="plain"
                  aria-label={`Reset password of ${user.name}`}
                  onClick={() => setResetting(user)}
                >
                  Reset password
                </Button>
              )
            }
          />
        )
      })}
      {resetting && (
        <ConfirmDialog
          title="Create a reset link?"
          confirm="Create link"
          busy="Creating…"
          onConfirm={async () => onCreated(resetting, await createPasswordReset(resetting.id))}
          problem={(error) => errorMessage(error, "Creating the reset link")}
          onClose={() => setResetting(null)}
        >
          <p className="card-text">
            It sets a new password for {resetting.email} and signs out every browser of that account. The phone keeps
            recording.
          </p>
        </ConfirmDialog>
      )}
    </Rows>
  )
}
