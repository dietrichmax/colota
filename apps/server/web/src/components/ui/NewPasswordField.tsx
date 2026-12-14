/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { useState } from "react"
import { MIN_PASSWORD_LENGTH } from "../../password/rules.ts"
import { IconButton } from "./IconButton.tsx"
import { EyeIcon } from "./icons.tsx"
import { TextField } from "./TextField.tsx"

/** A new password, with a button that shows it instead of a field to type it again. */
export function NewPasswordField({ name, autoFocus }: { name: string; autoFocus?: boolean }) {
  const [shown, setShown] = useState(false)
  return (
    <TextField
      label="New password"
      name={name}
      type={shown ? "text" : "password"}
      autoComplete="new-password"
      required
      autoFocus={autoFocus}
      minLength={MIN_PASSWORD_LENGTH}
      hint={`At least ${MIN_PASSWORD_LENGTH} characters.`}
      trailing={
        <IconButton label="Show password" aria-pressed={shown} onClick={() => setShown(!shown)}>
          <EyeIcon />
        </IconButton>
      }
    />
  )
}
