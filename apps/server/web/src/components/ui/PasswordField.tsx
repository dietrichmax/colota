/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { type InputHTMLAttributes, type ReactNode, useState } from "react"
import { IconButton } from "./IconButton.tsx"
import { EyeIcon } from "./icons.tsx"
import { TextField } from "./TextField.tsx"

type Props = InputHTMLAttributes<HTMLInputElement> & { label?: string; hint?: ReactNode }

/** A password, with a button in the field that shows it. */
export function PasswordField({ label = "Password", ...input }: Props) {
  const [shown, setShown] = useState(false)
  return (
    <TextField
      label={label}
      name="password"
      autoComplete="current-password"
      required
      // A shown password is text, which some browsers send to a spelling service.
      spellCheck={false}
      autoCapitalize="none"
      {...input}
      type={shown ? "text" : "password"}
      trailing={
        <IconButton label={`Show ${label.toLowerCase()}`} aria-pressed={shown} onClick={() => setShown(!shown)}>
          <EyeIcon />
        </IconButton>
      }
    />
  )
}
