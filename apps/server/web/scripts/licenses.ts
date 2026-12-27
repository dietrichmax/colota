/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

// Writes dist/web/licenses.txt, the license texts of the libraries and icons in the bundles. Part of `npm run build`.
// It names no versions, since the server shows its own only before the setup.
import { readdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"

const root = join(import.meta.dirname, "../..")
const read = (...path: string[]) => readFileSync(join(root, ...path), "utf8")

/** From the package's license files, or from the license section at the end of its readme. */
function licenseOf(path: string): string {
  const names = readdirSync(join(root, path))
  const files = names.filter((name) => /^(licen[sc]e|copying|notice)/i.test(name))
  const readme = names.find((name) => /^readme/i.test(name))
  let text = files.map((name) => read(path, name).trim()).join("\n\n")
  if (!text && readme) text = read(path, readme).match(/^#+ licen[sc]e[\s\S]*/im)?.[0] ?? ""
  if (!/permi(ssion|tted)/i.test(text)) throw new Error(`${path} has no license text`)
  return text.trim()
}

const { packages }: { packages: Record<string, { license: string; dev?: boolean }> } = JSON.parse(
  read("package-lock.json")
)
// copied-licenses.txt has by hand what no license file names: copied code, and abstract-logging with only a link.
const parts = Object.entries(packages)
  .filter(([path, { dev }]) => path && !dev && path !== "node_modules/abstract-logging")
  .map(([path, { license }]) => `${path.split("node_modules/").at(-1)} (${license})\n\n${licenseOf(path)}`)
const icons = read("web/src/components/ui/glyphs.ts").match(/\/\*\n([\s\S]*?)\n\*\//)
if (!icons) throw new Error("glyphs.ts has no license text")
parts.push(`Lucide icons\n\n${icons[1]}`, read("web/scripts/copied-licenses.txt").trim())

writeFileSync(join(root, "dist/web/licenses.txt"), parts.join(`\n\n${"-".repeat(80)}\n\n`) + "\n")
