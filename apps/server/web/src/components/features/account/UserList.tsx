/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { useState } from "react"
import { createPasswordReset, type User } from "../../../api.ts"
import { loginKey } from "../../../password/index.ts"
import { passwordMessage } from "../../../utils/passwordMessage.ts"
import { withLoginKey } from "../../../utils/signIn.ts"
import { Button } from "../../ui/Button.tsx"
import { UserIcon } from "../../ui/icons.tsx"
import { ListRow } from "../../ui/ListRow.tsx"
import { PasswordForm } from "../../ui/PasswordForm.tsx"
import { Rows } from "../../ui/Rows.tsx"

type Props = { email: string; users: User[]; onCreated: (user: User, token: string) => void }

export function UserList({ email, users, onCreated }: Props) {
  const [resetting, setResetting] = useState<string | null>(null)

  async function create(user: User, password: string): Promise<string | null> {
    const result = await withLoginKey(email, password, loginKey, (key) => createPasswordReset(user.id, key))
    if (result.kind !== "ok") return passwordMessage(result, "Creating the reset link")
    setResetting(null)
    onCreated(user, result.token)
    return null
  }

  return (
    <Rows label="Users" titled>
      {users.map((user) => (
        <ListRow
          key={user.id}
          icon={<UserIcon />}
          title={user.name}
          status={user.role === "admin" ? `${user.email} · Admin` : user.email}
          actions={
            user.email !== email &&
            resetting !== user.id && (
              <Button
                variant="plain"
                aria-label={`Reset the password of ${user.name}`}
                onClick={() => setResetting(user.id)}
              >
                Reset password
              </Button>
            )
          }
        >
          {resetting === user.id && (
            <>
              <p className="card-text">
                A reset link sets a new password for {user.email} and signs out every browser of that account. The phone
                keeps recording. Enter your password to create the link.
              </p>
              <PasswordForm
                email={email}
                submit="Create link"
                busy="Creating…"
                onSubmit={(password) => create(user, password)}
                onCancel={() => setResetting(null)}
              />
            </>
          )}
        </ListRow>
      ))}
    </Rows>
  )
}
