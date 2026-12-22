/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

const root = document.documentElement
const darkScheme = matchMedia("(prefers-color-scheme: dark)")
const isDark = () => root.dataset.theme === "dark" || (!root.dataset.theme && darkScheme.matches)

// A <source data-dark-source> follows the system theme by its media query; a theme chosen in the header overrides it.
function syncDarkSources() {
  const media = { dark: "all", light: "not all" }[root.dataset.theme] ?? "(prefers-color-scheme: dark)"
  for (const source of document.querySelectorAll("source[data-dark-source]")) source.media = media
}

function initTheme() {
  syncDarkSources()
  for (const button of document.querySelectorAll("[data-theme-toggle]")) {
    button.addEventListener("click", () => {
      const next = isDark() ? "light" : "dark"
      root.dataset.theme = next
      syncDarkSources()
      try {
        localStorage.setItem("theme", next)
      } catch {}
    })
  }
}

function initLightbox() {
  const dialog = document.querySelector("[data-lightbox]")
  if (!dialog) return
  const img = dialog.querySelector("[data-lightbox-img]")
  const label = dialog.querySelector("[data-lightbox-label]")
  const count = dialog.querySelector("[data-lightbox-count]")
  let items = []
  let index = 0

  const show = (i) => {
    index = (i + items.length) % items.length
    const item = items[index]
    const text = (isDark() && item.dataset.labelDark) || item.dataset.label
    img.src = (isDark() && item.dataset.srcDark) || item.dataset.src
    img.alt = text
    label.textContent = text
    count.textContent = items.length > 1 ? `${index + 1} / ${items.length}` : ""
    dialog.classList.toggle("single", items.length < 2)
  }

  for (const gallery of document.querySelectorAll("[data-gallery]")) {
    const own = [...gallery.querySelectorAll(".gallery-item")]
    own.forEach((item, i) =>
      item.addEventListener("click", () => {
        items = own
        show(i)
        dialog.showModal()
      })
    )
  }
  dialog.querySelector("[data-lightbox-prev]").addEventListener("click", () => show(index - 1))
  dialog.querySelector("[data-lightbox-next]").addEventListener("click", () => show(index + 1))
  dialog.querySelector("[data-lightbox-close]").addEventListener("click", () => dialog.close())
  dialog.addEventListener("click", (event) => {
    if (event.target === dialog) dialog.close()
  })
  dialog.addEventListener("keydown", (event) => {
    if (event.key === "ArrowLeft") show(index - 1)
    if (event.key === "ArrowRight") show(index + 1)
  })
}

function initOutline() {
  const outline = document.querySelector("[data-outline]")
  if (!outline || !("IntersectionObserver" in window)) return
  const links = new Map([...outline.querySelectorAll("a")].map((a) => [decodeURIComponent(a.hash.slice(1)), a]))
  const headings = [...links.keys()].map((id) => document.getElementById(id)).filter(Boolean)
  const visible = new Set()
  const mark = () => {
    const current =
      headings.find((h) => visible.has(h)) ?? headings.filter((h) => h.getBoundingClientRect().top < 0).pop()
    for (const a of links.values()) a.classList.remove("on")
    if (current) links.get(current.id)?.classList.add("on")
  }
  const observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) entry.isIntersecting ? visible.add(entry.target) : visible.delete(entry.target)
      mark()
    },
    { rootMargin: "-64px 0px -60% 0px" }
  )
  headings.forEach((h) => observer.observe(h))
}

// The menu covers the text it jumps to, so it closes with the jump, a tap beside it and Escape.
function initPagebarMenu() {
  const menu = document.querySelector(".pagebar-toc")
  if (!menu) return
  document.addEventListener("click", (event) => {
    if (!menu.contains(event.target) || event.target.closest("a")) menu.open = false
  })
  menu.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || !menu.open) return
    menu.open = false
    menu.querySelector("summary").focus()
  })
}

// Brings the current page into view where the list is taller than the window; near the top it stays where it is.
function initSidebar() {
  const side = document.querySelector(".side")
  const current = side?.querySelector(".side-item.on")
  if (!current) return
  const below = current.getBoundingClientRect().bottom - side.getBoundingClientRect().bottom
  if (below > 0) side.scrollTop = below + side.clientHeight / 2
}

function initCopy() {
  for (const head of document.querySelectorAll(".code-head")) {
    const pre = head.parentElement.querySelector("pre")
    const button = document.createElement("button")
    button.type = "button"
    button.className = "copy"
    button.innerHTML = '<svg class="i sm" aria-hidden="true"><use href="#i-copy"></use></svg><span>Copy</span>'
    const label = button.lastChild
    button.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(pre.innerText.replace(/\n$/, ""))
        label.textContent = "Copied"
      } catch {
        label.textContent = "Select and copy"
      }
      setTimeout(() => (label.textContent = "Copy"), 1500)
    })
    head.append(button)
  }
}

function initTabs() {
  document.querySelectorAll("[data-tabs]").forEach((box, b) => {
    const list = box.querySelector("[role=tablist]")
    const tabs = [...list.children]
    const panels = [...box.querySelectorAll(":scope > [role=tabpanel]")]
    const select = (i) =>
      tabs.forEach((tab, n) => {
        tab.setAttribute("aria-selected", String(n === i))
        tab.tabIndex = n === i ? 0 : -1
        panels[n].hidden = n !== i
      })
    tabs.forEach((tab, i) => {
      tab.id = `tab-${b}-${i}`
      panels[i].id = `tab-${b}-${i}-panel`
      tab.setAttribute("aria-controls", panels[i].id)
      panels[i].setAttribute("aria-labelledby", tab.id)
      tab.addEventListener("click", () => select(i))
      tab.addEventListener("keydown", (event) => {
        const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key]
        if (!step) return
        const next = (i + step + tabs.length) % tabs.length
        select(next)
        tabs[next].focus()
      })
    })
    list.hidden = false
    select(0)
  })
}

initTheme()
initLightbox()
initOutline()
initPagebarMenu()
initSidebar()
initCopy()
initTabs()
