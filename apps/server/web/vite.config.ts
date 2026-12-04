/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import react from "@vitejs/plugin-react"
import { defineConfig } from "vite"

export default defineConfig({
  root: import.meta.dirname,
  plugins: [react()],
  build: {
    outDir: "../dist/web",
    emptyOutDir: true,
    // The CSP allows no inline fonts or scripts.
    assetsInlineLimit: 0,
    modulePreload: { polyfill: false }
  },
  worker: { format: "es" },
  server: { proxy: { "/api": "http://localhost:3000" } }
})
