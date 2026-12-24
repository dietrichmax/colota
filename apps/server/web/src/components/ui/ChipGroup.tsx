/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { CheckIcon } from "./icons.tsx"
import "./ChipGroup.css"

type Props<T> = {
  options: { value: T; label: string }[]
  /** The pressed chip; null presses none. */
  value: T | null
  onPick: (value: T) => void
  className?: string
} & ({ label: string; labelledBy?: never } | { label?: never; labelledBy: string })

/** The app's ChipGroup: one choice of a few, the pressed one on primaryContainer with a leading check. */
export function ChipGroup<T extends string | number>({
  options,
  value,
  onPick,
  className,
  label,
  labelledBy
}: Props<T>) {
  return (
    <div
      className={className ? `chip-group ${className}` : "chip-group"}
      role="group"
      aria-label={label}
      aria-labelledby={labelledBy}
    >
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          className="pressable"
          aria-pressed={value === option.value}
          onClick={() => value !== option.value && onPick(option.value)}
        >
          {value === option.value && <CheckIcon strokeWidth={2} />}
          {option.label}
        </button>
      ))}
    </div>
  )
}
