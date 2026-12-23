/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

// What the link generator and the setup cards share.
import { encode } from "./vendor/uqr.mjs"

export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag)
  for (const [name, value] of Object.entries(attrs)) {
    if (value === false || value == null) continue
    if (name.startsWith("on")) el.addEventListener(name.slice(2), value)
    else if (name === "checked" || name === "value") el[name] = value
    else el.setAttribute(name, value === true ? "" : value)
  }
  el.append(...children.flat(Infinity).filter((c) => c != null && c !== false))
  return el
}

export function field(label, el, show) {
  return h("div", { class: "gen-field", "data-show": show }, h("label", { for: el.id }, label), el)
}

export const isShown = (el) => !el.closest("[hidden]")

/** A hidden or invalid field reads as empty, so it stays out of the link. */
export const usableValue = (el) => (isShown(el) && el.validity.valid ? el.value : "")

export function qrSvg(link) {
  const { size, data } = encode(link, { ecc: "L", border: 2 })
  let d = ""
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) if (data[y][x]) d += `M${x},${y}h1v1h-1z`
  const ns = "http://www.w3.org/2000/svg"
  const svg = document.createElementNS(ns, "svg")
  svg.setAttribute("viewBox", `0 0 ${size} ${size}`)
  svg.setAttribute("shape-rendering", "crispEdges")
  svg.setAttribute("role", "img")
  svg.setAttribute("aria-label", "QR code of the setup link")
  const bg = document.createElementNS(ns, "rect")
  bg.setAttribute("fill", "white")
  bg.setAttribute("width", size)
  bg.setAttribute("height", size)
  const path = document.createElementNS(ns, "path")
  path.setAttribute("fill", "black")
  path.setAttribute("d", d)
  svg.append(bg, path)
  return svg
}

export function flash(button, done, idle) {
  button.textContent = done
  setTimeout(() => (button.textContent = idle), 2000)
}

export async function copyLink(button, link) {
  try {
    await navigator.clipboard.writeText(link)
    flash(button, "Copied!", "Copy link")
  } catch {
    flash(button, "Select the link and copy it", "Copy link")
  }
}
