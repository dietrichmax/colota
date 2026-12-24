/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { ButtonHTMLAttributes } from "react"
import "./LinkButton.css"

/** A button that reads as a link in the text around it. */
export function LinkButton({ className = "", ...props }: ButtonHTMLAttributes<HTMLButtonElement>) {
  return <button type="button" className={`link-button ${className}`.trim()} {...props} />
}
