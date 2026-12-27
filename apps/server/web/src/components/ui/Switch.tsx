/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { type InputHTMLAttributes, useId } from "react"
import "./Switch.css"

type Props = Omit<InputHTMLAttributes<HTMLInputElement>, "type" | "role"> & { label: string; hint?: string }

/** A row with a setting that is on or off and takes effect at once. */
export function Switch({ label, hint, ...input }: Props) {
  const id = useId()
  return (
    <div className="row">
      <span className="row-label">
        <label htmlFor={id}>{label}</label>
        {hint && (
          <span id={`${id}-hint`} className="switch-hint">
            {hint}
          </span>
        )}
      </span>
      <input
        id={id}
        type="checkbox"
        role="switch"
        className="switch"
        aria-describedby={hint ? `${id}-hint` : undefined}
        {...input}
      />
    </div>
  )
}
