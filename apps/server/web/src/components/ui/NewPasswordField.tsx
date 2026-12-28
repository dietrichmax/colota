/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { ComponentProps } from "react"
import { MIN_PASSWORD_LENGTH } from "../../password/rules.ts"
import { PasswordField } from "./PasswordField.tsx"

type Props = ComponentProps<typeof PasswordField> & { hint?: string }

export function NewPasswordField({ label = "New password", hint, ...input }: Props) {
  return (
    <PasswordField
      label={label}
      autoComplete="new-password"
      minLength={MIN_PASSWORD_LENGTH}
      hint={`At least ${MIN_PASSWORD_LENGTH} characters.${hint ? ` ${hint}` : ""}`}
      {...input}
    />
  )
}
