/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { useState } from "react"
import { IconButton } from "../../ui/IconButton.tsx"
import { InfoIcon } from "../../ui/icons.tsx"
import type { Credit } from "./credits.ts"
import { MapCredits } from "./MapCredits.tsx"

/** The credits in a map's corner, behind an info button on a phone, where they would take two lines of it. */
export function FloatingCredits({ credits }: { credits: Credit[] }) {
  const [open, setOpen] = useState(false)
  if (!credits.length) return null
  return (
    <div className={open ? "day-map-credits open" : "day-map-credits"}>
      <p id="day-map-credits">
        <MapCredits credits={credits} />
      </p>
      <IconButton
        label="Map credits"
        aria-expanded={open}
        aria-controls="day-map-credits"
        onClick={() => setOpen(!open)}
      >
        <InfoIcon />
      </IconButton>
    </div>
  )
}
