/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { useId } from "react"
import { MIN_PASSWORD_LENGTH } from "../../../password/rules.ts"
import { Card } from "../../ui/Card.tsx"
import { TextField } from "../../ui/TextField.tsx"

/** The fields of a new account, read back with `readAccount`. */
export function AccountCards({ title }: { title: string }) {
  const [accountId, historyId] = [useId(), useId()]
  return (
    <>
      <Card aria-labelledby={accountId}>
        <h2 id={accountId}>{title}</h2>
        <div className="fields">
          <TextField label="Name" name="name" autoComplete="name" required maxLength={100} />
          <TextField label="Email" name="email" type="email" autoComplete="username" required />
          <TextField
            label="Password"
            name="password"
            type="password"
            autoComplete="new-password"
            required
            minLength={MIN_PASSWORD_LENGTH}
            hint={`At least ${MIN_PASSWORD_LENGTH} characters.`}
          />
        </div>
      </Card>
      <Card tight aria-labelledby={historyId}>
        <h2 id={historyId}>Your password also unlocks your history</h2>
        <p className="card-text">
          Your locations are stored encrypted. Your password opens them in the browser, so a password manager can keep
          it for you.
        </p>
      </Card>
    </>
  )
}

export function readAccount(form: HTMLFormElement) {
  const data = new FormData(form)
  const field = (name: string) => String(data.get(name) ?? "")
  return { name: field("name"), email: field("email"), password: field("password") }
}
