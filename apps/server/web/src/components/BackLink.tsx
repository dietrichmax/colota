/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { ChevronLeftIcon } from "./icons.tsx"
import "./BackLink.css"

/** "‹ Devices & access" over a page heading: back to the page it was opened from. */
export function BackLink({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button type="button" className="back-link" onClick={onClick}>
      <ChevronLeftIcon />
      {label}
    </button>
  )
}
