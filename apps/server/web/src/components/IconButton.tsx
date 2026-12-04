/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { ButtonHTMLAttributes } from "react"
import "./Button.css"
import "./IconButton.css"

type Props = Omit<ButtonHTMLAttributes<HTMLButtonElement>, "className" | "aria-label"> & { label: string }

export function IconButton({ label, type = "button", ...props }: Props) {
  return <button type={type} className="button outlined icon-button" aria-label={label} {...props} />
}
