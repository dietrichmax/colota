/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { IDLE_MINUTES } from "../../../hooks/useIdleLock.ts"
import { Checkbox } from "../../ui/Checkbox.tsx"

type Props = { checked: boolean; onChange: (checked: boolean) => void; disabled?: boolean }

export function KeepUnlocked({ checked, onChange, disabled }: Props) {
  return (
    <Checkbox
      label="Keep unlocked in this browser"
      hint={`For 7 days. Anyone who uses this browser in that time can see your history. Otherwise it locks after ${IDLE_MINUTES} minutes without use.`}
      checked={checked}
      disabled={disabled}
      onChange={(event) => onChange(event.target.checked)}
    />
  )
}
