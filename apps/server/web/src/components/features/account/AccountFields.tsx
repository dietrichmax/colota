/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { NewPasswordField } from "../../ui/NewPasswordField.tsx"
import { TextField } from "../../ui/TextField.tsx"

/** The fields of a new account, read back with `readAccount`. */
export function AccountFields() {
  return (
    <div className="form-stack">
      <TextField label="Name" name="name" autoComplete="name" required maxLength={100} />
      <TextField label="Email" name="email" type="email" autoComplete="username" required />
      <NewPasswordField label="Password" hint="It also unlocks your history, so keep it in a password manager." />
    </div>
  )
}

export function readAccount(form: HTMLFormElement) {
  const data = new FormData(form)
  const field = (name: string) => String(data.get(name) ?? "")
  return { name: field("name"), email: field("email"), password: field("password") }
}
