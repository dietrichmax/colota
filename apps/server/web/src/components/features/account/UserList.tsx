/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { useState } from "react"
import type { Usage } from "../../../api/history.ts"
import { createPasswordReset, type User } from "../../../api/users.ts"
import { loginKey } from "../../../password/index.ts"
import { passwordMessage } from "../../../utils/passwordMessage.ts"
import { withLoginKey } from "../../../utils/signIn.ts"
import { sizeText } from "../../../utils/sizeText.ts"
import { Button } from "../../ui/Button.tsx"
import { ListRow } from "../../ui/ListRow.tsx"
import { PasswordDialog } from "../../ui/PasswordDialog.tsx"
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

  async function create(user: User, password: string): Promise<string | null> {
    const result = await withLoginKey(email, password, loginKey, (key) => createPasswordReset(user.id, key))
    if (result.kind !== "ok") return passwordMessage(result, "Creating the reset link")
    onCreated(user, result.token)
    return null
  }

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
        <PasswordDialog
          title="Create a reset link?"
          text={`It sets a new password for ${resetting.email} and signs out every browser of that account. The phone keeps recording.`}
          email={email}
          submit="Create link"
          busy="Creating…"
          onSubmit={(password) => create(resetting, password)}
          onClose={() => setResetting(null)}
        />
      )}
    </Rows>
  )
}
