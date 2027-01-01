/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { IDLE_MINUTES } from "../../../hooks/useIdle.ts"
import { Checkbox } from "../../ui/Checkbox.tsx"

type Props = { checked: boolean; onChange: (checked: boolean) => void; disabled?: boolean }

export function StaySignedIn({ checked, onChange, disabled }: Props) {
  return (
    <Checkbox
      label="Stay signed in for 7 days"
      hint={`Anyone who uses this browser in that time can see your history. Otherwise you sign in again after ${IDLE_MINUTES} minutes without use or when the page reloads.`}
      checked={checked}
      disabled={disabled}
      onChange={(event) => onChange(event.target.checked)}
    />
  )
}
