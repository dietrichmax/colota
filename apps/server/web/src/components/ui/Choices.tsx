/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import "./Choices.css"

type Props<T> = {
  options: { value: T; label: string }[]
  /** The current one; null marks none. */
  value: T | null
  onPick: (value: T) => void
  className?: string
} & ({ label: string; labelledBy?: never } | { label?: never; labelledBy: string })

export function Choices<T extends string | number>({ options, value, onPick, className, label, labelledBy }: Props<T>) {
  return (
    <div
      className={className ? `choices ${className}` : "choices"}
      role="group"
      aria-label={label}
      aria-labelledby={labelledBy}
    >
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-pressed={value === option.value}
          onClick={() => value !== option.value && onPick(option.value)}
        >
          {option.label}
        </button>
      ))}
    </div>
  )
}
