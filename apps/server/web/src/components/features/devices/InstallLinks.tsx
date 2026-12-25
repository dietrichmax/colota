/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { Fragment } from "react"
import {
  FDROID_URL,
  GITHUB_RELEASES_URL,
  IZZYONDROID_URL,
  PLAY_STORE_WEB_URL
} from "../../../../../../../packages/shared/src/links.ts"

const STORES = [
  ["Google Play", PLAY_STORE_WEB_URL],
  ["F-Droid", FDROID_URL],
  ["IzzyOnDroid", IZZYONDROID_URL],
  ["GitHub", GITHUB_RELEASES_URL]
]

export function InstallLinks() {
  return STORES.map(([name, url], index) => (
    <Fragment key={name}>
      {index > 0 && (index < STORES.length - 1 ? ", " : " or ")}
      <a href={url} target="_blank" rel="noreferrer">
        {name}
      </a>
    </Fragment>
  ))
}
