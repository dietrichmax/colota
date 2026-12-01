/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { buildApp } from "./app.ts"

const port = Number(process.env.PORT) || 3000
const app = buildApp()

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => void app.close())
}

void app.listen({ port, host: "0.0.0.0" }).then(() => console.log(`Server running on port ${port}`))
