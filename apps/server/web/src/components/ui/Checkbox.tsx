/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { type InputHTMLAttributes, useId } from "react"
import "./Checkbox.css"

type Props = Omit<InputHTMLAttributes<HTMLInputElement>, "type"> & { label: string; hint?: string }

export function Checkbox({ label, hint, ...input }: Props) {
  const id = useId()
  return (
    <div className="checkbox">
      <input id={id} type="checkbox" aria-describedby={hint ? `${id}-hint` : undefined} {...input} />
      <label htmlFor={id} className="checkbox-text">
        {label}
        {hint && (
          <span id={`${id}-hint`} className="checkbox-hint">
            {hint}
          </span>
        )}
      </label>
    </div>
  )
}
