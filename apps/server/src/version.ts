/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import packageJson from "../package.json" with { type: "json" }

export const VERSION = packageJson.version

/** The lowest `versionCode` of the app this server works with. Raise it with a change an older app can't take. */
export const MIN_APP = 57
