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
    modulePreload: { polyfill: false },
    // Just above the lazily loaded MapLibre chunk, so a new big chunk still warns.
    chunkSizeWarningLimit: 1100
  },
  worker: { format: "es" },
  // The scan doesn't follow `?worker` imports, so Vite would find Argon2 at the first password and reload the page.
  optimizeDeps: { entries: ["index.html", "src/password/worker.ts"] },
  server: { proxy: { "/api": "http://localhost:3000" } }
})
