/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { CREDITS } from "./mapSetup.ts"

/** The map's credits: maps.mxd.codes's links, or the attribution an admin gave the street map. */
export function MapCredits() {
  return CREDITS.map(({ url, label }) =>
    url ? (
      <a key={label} href={url} target="_blank" rel="noreferrer">
        {label}
      </a>
    ) : (
      <span key={label}>{label}</span>
    )
  )
}
