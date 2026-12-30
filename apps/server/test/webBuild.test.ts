import assert from "node:assert/strict"
import { join } from "node:path"
import { test } from "node:test"
import { build, type Rolldown } from "vite"

test("a build loads the shared controls before the web UI's own button styles, which override them", async () => {
  const { output } = (await build({
    configFile: join(import.meta.dirname, "../web/vite.config.ts"),
    logLevel: "silent",
    build: { write: false }
  })) as Rolldown.RolldownOutput
  const text = (name: string) => {
    const asset = output.find(({ fileName }) => fileName === name)
    assert.ok(asset?.type === "asset")
    return String(asset.source)
  }
  const css = [...text("index.html").matchAll(/<link rel="stylesheet"[^>]*href="\/([^"]+)"/g)]
    .map(([, name]) => text(name))
    .join("")

  const rules = [...css.matchAll(/\.button\.plain\{[^}]*(color-card|underline)/g)].map(([, rule]) => rule)
  assert.deepEqual(
    rules,
    ["color-card", "underline"],
    "the shared fill, once, then the web UI's rule that takes it off"
  )
})
