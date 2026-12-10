/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import "./Bar.css"

/** A share from 0 to 1 as a filled bar, red when `full`. Text beside it says the number, so readers skip it. */
export function Bar({ share, full }: { share: number; full?: boolean }) {
  return (
    <div className={full ? "bar full" : "bar"} aria-hidden="true">
      <span style={{ width: `${Math.min(share, 1) * 100}%` }} />
    </div>
  )
}
