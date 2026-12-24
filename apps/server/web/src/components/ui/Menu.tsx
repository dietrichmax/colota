/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { type ReactNode, useRef } from "react"
import { useCloseBeside } from "../../hooks/useCloseBeside.ts"
import { CheckIcon } from "./icons.tsx"
import "./Menu.css"

type MenuItem = {
  label: string
  sub?: string
  icon: ReactNode
  /** Set on the items of a choice, true on the one that holds. */
  current?: boolean
  onSelect: () => void
}

type Props = {
  label: string
  /** The button that opens the menu, given the function that opens it under the button. */
  trigger: (open: (button: HTMLElement) => void) => ReactNode
  head?: ReactNode
  items: MenuItem[]
}

/** A popover of actions or choices under its button: modal for the focus and Esc, but without a scrim. */
export function Menu({ label, trigger, head, items }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const closeBeside = useCloseBeside(dialog)
  const close = () => dialog.current!.close()

  function open(button: HTMLElement) {
    const box = button.getBoundingClientRect()
    dialog.current!.style.setProperty("--anchor-right", `${document.documentElement.clientWidth - box.right}px`)
    dialog.current!.showModal()
    // Up from the button's edge where it would run off the screen.
    const top = Math.max(8, Math.min(box.bottom + 8, window.innerHeight - dialog.current!.offsetHeight - 8))
    dialog.current!.style.setProperty("--anchor-top", `${top}px`)
  }

  return (
    <>
      {trigger(open)}
      <dialog ref={dialog} className="menu floating" aria-label={label} {...closeBeside}>
        <div className="menu-body">
          {head}
          <ul>
            {items.map(({ label, sub, icon, current, onSelect }, index) => (
              <li key={index}>
                <button
                  type="button"
                  className="pressable"
                  aria-pressed={current}
                  onClick={() => {
                    close()
                    onSelect()
                  }}
                >
                  {icon}
                  <span className="menu-text">
                    <span>{label}</span>
                    {sub && <span className="menu-sub">{sub}</span>}
                  </span>
                  {current && <CheckIcon size={20} />}
                </button>
              </li>
            ))}
          </ul>
        </div>
      </dialog>
    </>
  )
}
