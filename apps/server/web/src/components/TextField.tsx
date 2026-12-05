/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { type InputHTMLAttributes, type ReactNode, useId } from "react"
import "./TextField.css"

type Props = InputHTMLAttributes<HTMLInputElement> & {
  label: string
  hint?: ReactNode
  /** A control beside the input, as the show-password button. */
  trailing?: ReactNode
}

export function TextField({ label, hint, trailing, ...input }: Props) {
  const id = useId()
  const field = <input id={id} className="field-input" aria-describedby={hint ? `${id}-hint` : undefined} {...input} />
  return (
    <div className="field">
      <label className="field-label" htmlFor={id}>
        {label}
      </label>
      {trailing ? (
        <div className="field-row">
          {field}
          {trailing}
        </div>
      ) : (
        field
      )}
      {hint && (
        <span id={`${id}-hint`} className="field-hint">
          {hint}
        </span>
      )}
    </div>
  )
}
