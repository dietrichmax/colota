/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { Credit } from "./credits.ts"

export function MapCredits({ credits }: { credits: Credit[] }) {
  return credits.map(({ url, label }, index) =>
    url ? (
      <a key={index} href={url} target="_blank" rel="noreferrer">
        {label}
      </a>
    ) : (
      <span key={index}>{label}</span>
    )
  )
}
