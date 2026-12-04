/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { derivePasswordKeys } from "./derive.ts"

self.onmessage = ({ data }: MessageEvent<{ email: string; password: string }>) => {
  self.postMessage(derivePasswordKeys(data.email, data.password))
}
