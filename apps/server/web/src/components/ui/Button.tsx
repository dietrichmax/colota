/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { ButtonHTMLAttributes } from "react"
import "./Button.css"

type Props = Omit<ButtonHTMLAttributes<HTMLButtonElement>, "className"> & {
  variant?: "primary" | "secondary" | "plain" | "danger"
}

export function Button({ variant = "primary", type = "button", ...props }: Props) {
  return <button type={type} className={`button ${variant}`} {...props} />
}
