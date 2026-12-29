import assert from "node:assert/strict"
import { readdirSync, readFileSync } from "node:fs"
import { join, relative } from "node:path"
import { test } from "node:test"
import { darkColors } from "../../../packages/shared/src/colors.ts"
import { serverLight } from "../web/scripts/tokens.ts"

const webSrc = join(import.meta.dirname, "../web/src")
const sharedCss = join(import.meta.dirname, "../../../packages/shared/src/css")

// The docs' rule from apps/docs/scripts/check-site.mjs, plus the font shorthand and each corner's radius: colours,
// spacing, radii and type sizes come from tokens.css.
function literals(css: string): string[] {
  const problems: string[] = []
  const declarations = css.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/(?:^|[;{\s])([a-z-]+)\s*:\s*([^;{}]+)/g)
  for (const [, prop, value] of declarations) {
    if (prop.startsWith("--")) continue
    if (/#[0-9a-f]{3,8}\b|\b(rgb|rgba|hsl|hsla)\(/i.test(value)) problems.push(`${prop}: ${value.trim()} is a colour`)
    if (
      /^(padding|margin|gap|row-gap|column-gap|border(-[a-z]+)*-radius|font(-size)?$)/.test(prop) &&
      (value.match(/\d+(\.\d+)?px/g) ?? []).some((n) => n !== "0px" && n !== "1px")
    ) {
      problems.push(`${prop}: ${value.trim()} is a pixel size`)
    }
  }
  return problems
}

test("the web UI's CSS and the controls it shares with the docs take their colours, spacing, radii and type sizes from the shared tokens", () => {
  const files = [webSrc, sharedCss].flatMap((dir) =>
    readdirSync(dir, { recursive: true, encoding: "utf8" })
      .filter((file) => file.endsWith(".css") && file !== "tokens.css")
      .map((file) => join(dir, file))
  )
  const problems = files.flatMap((file) =>
    literals(readFileSync(file, "utf8")).map((problem) => `${relative(webSrc, file)}: ${problem}`)
  )

  assert.ok(files.length > 40, "the CSS files were found")
  assert.ok(files.includes(join(sharedCss, "controls.css")), "the shared controls were found")
  assert.deepEqual(problems, [], "use a token from tokens.css or a calc() of tokens")
})

test("the rule catches a colour or a pixel size and lets the hairline, sizes and custom properties through", () => {
  const css = `.a {
    color: #fff;
    background: rgb(0 0 0 / 50%);
    padding: 0 12px;
    margin-top: 6px;
    gap: 10px;
    border-radius: 6px;
    border-top-left-radius: 4px;
    font-size: 13px;
    font: 500 14px var(--font);
    border: 1px solid var(--color-border);
    margin: 0px;
    width: 40px;
    font-weight: 600;
    --shade: #000;
    row-gap: var(--space-sm);
    /* border-radius: 6px */
  }
  @media (max-width: 700px) {
    .b {
      padding: calc(20px + var(--space-lg));
    }
  }`

  assert.deepEqual(literals(css), [
    "color: #fff is a colour",
    "background: rgb(0 0 0 / 50%) is a colour",
    "padding: 0 12px is a pixel size",
    "margin-top: 6px is a pixel size",
    "gap: 10px is a pixel size",
    "border-radius: 6px is a pixel size",
    "border-top-left-radius: 4px is a pixel size",
    "font-size: 13px is a pixel size",
    "font: 500 14px var(--font) is a pixel size",
    "padding: calc(20px + var(--space-lg)) is a pixel size"
  ])
})

test("link actions remain identifiable without hover or an accent colour", () => {
  for (const file of ["components/ui/LinkButton.css", "components/ui/Snackbar.css"]) {
    const css = readFileSync(join(webSrc, file), "utf8")
    assert.match(css.split("@media")[0], /text-decoration:\s*underline/, file)
  }
})

function channels(hex: string): number[] {
  return [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16))
}

function luminance(rgb: number[]): number {
  const [r, g, b] = rgb.map((value) => {
    const c = value / 255
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

function contrast(...colors: [number[], number[]]): number {
  const [low, high] = colors.map(luminance).sort((a, b) => a - b)
  return (high + 0.05) / (low + 0.05)
}

test("text keeps 4.5:1 and a field's outline 3:1 in the web UI, in both themes", () => {
  for (const colors of [serverLight, darkColors]) {
    const { background, surfaceRaised, well, primaryContainer } = colors
    const pairs: [number, string, string[]][] = [
      [4.5, colors.text, [background, surfaceRaised, well, primaryContainer]],
      [4.5, colors.textSecondary, [background, surfaceRaised, well, primaryContainer]],
      [4.5, colors.error, [background, surfaceRaised, well]],
      [4.5, colors.warning, [background, surfaceRaised, well]],
      [4.5, colors.success, [background, surfaceRaised, well]],
      [3, colors.border, [background, surfaceRaised]]
    ]
    for (const [least, ink, grounds] of pairs)
      for (const ground of grounds) {
        const found = contrast(channels(ink), channels(ground))
        assert.ok(found >= least, `${ink} on ${ground}: ${found.toFixed(2)}`)
      }
  }
})

test("a danger button's label keeps 4.5:1 at rest, on hover and while pressed, in both themes", () => {
  const css = readFileSync(join(sharedCss, "controls.css"), "utf8")
  const layers = [...css.matchAll(/--(?:hover|press)-layer: .*var\(--color-text\) (\d+)%/g)].map(([, share]) =>
    Number(share)
  )
  assert.equal(layers.length, 2, "both layers of the danger button were found")

  for (const colors of [serverLight, darkColors]) {
    const [fill, text, label] = [colors.error, colors.text, colors.textOnPrimary].map(channels)
    for (const share of [0, ...layers]) {
      const shown = fill.map((value, i) => value + ((text[i] - value) * share) / 100)
      const found = contrast(shown, label)
      assert.ok(found >= 4.5, `${colors.error} under ${share} % text: ${found.toFixed(2)}`)
    }
  }
})
