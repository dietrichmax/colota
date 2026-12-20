/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { buildSetupLinkFromConfig } from "../shared/setupSchema.ts"
import { SETUP_CARDS, cardAddress, cardConfig } from "./setup-cards.js"
import { copyLink, field, h, qrSvg } from "./setup-form.js"

const root = document.querySelector("[data-setup-card]")
const card = SETUP_CARDS[root.dataset.setupCard]
const onAndroid = /Android/.test(navigator.userAgent)
let link = ""

const hint = h("p", { class: "gen-hint", id: "setup-hint", "aria-live": "polite" })

function showHint() {
  hint.textContent = (address.value.trim() && cardAddress(card, address.value).hint) || ""
}

function control({ key, label, placeholder, secret, options }) {
  if (options) {
    const radios = Object.entries(options).map(([value, text], i) =>
      h("label", {}, h("input", { type: "radio", name: key, value, checked: i === 0 }), text)
    )
    return h("fieldset", { class: "gen-choice" }, h("legend", {}, label), radios)
  }
  const isAddress = key === "address"
  const input = h("input", {
    class: "field-input",
    id: `setup-${key}`,
    name: key,
    type: isAddress ? "url" : secret ? "password" : "text",
    placeholder,
    autocomplete: "off",
    autocapitalize: "none",
    spellcheck: "false",
    "aria-describedby": isAddress && hint.id
  })
  const box = field(label, input)
  if (isAddress) box.append(hint)
  return box
}

const fields = card.fields.map(control)
const address = fields[0].querySelector("input")
const open = h("a", { class: "button primary pill" }, "Open in Colota")
const copy = h(
  "button",
  { type: "button", class: "button plain pill", onclick: () => copyLink(copy, link) },
  "Copy link"
)
const linkText = h("div", { class: "gen-link" })
const result = h("div", { class: "setup-actions" }, onAndroid && open, linkText, copy)
const code = h("div", { class: "setup-code" })

const form = h("form", { onsubmit: (event) => event.preventDefault(), oninput: update }, fields, result)
address.addEventListener("input", () => (hint.textContent = ""))
address.addEventListener("change", showHint)

function update() {
  const config = cardConfig(card, Object.fromEntries(new FormData(form)))
  link = config ? buildSetupLinkFromConfig(config) : ""
  result.hidden = !link
  linkText.textContent = link
  open.href = link
  code.hidden = onAndroid && Boolean(link)
  code.replaceChildren(
    ...(link
      ? [h("div", { class: "gen-qr" }, qrSvg(link)), h("p", {}, "Scan with your phone")]
      : [
          h(
            "p",
            { class: "setup-empty" },
            `Fill in the ${fields.length > 1 ? "fields" : "field"} to get your setup ${onAndroid ? "link" : "code"}.`
          )
        ])
  )
}

update()
root.append(form, code)
root.hidden = false
