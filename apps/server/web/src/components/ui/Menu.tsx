/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { type ReactNode, useRef } from "react"
import "./Menu.css"

export type MenuItem = { label: string; icon: ReactNode; onSelect: () => void }

type Props = {
  label: string
  /** The button that opens the menu, given the function that opens it under the button. */
  trigger: (open: (button: HTMLElement) => void) => ReactNode
  head?: ReactNode
  items: MenuItem[]
}

/** A popover of actions under its button: modal for the focus and Esc, but without a scrim. */
export function Menu({ label, trigger, head, items }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const close = () => dialog.current!.close()

  function open(button: HTMLElement) {
    const box = button.getBoundingClientRect()
    dialog.current!.style.setProperty("--anchor-top", `${box.bottom + 8}px`)
    dialog.current!.style.setProperty("--anchor-right", `${document.documentElement.clientWidth - box.right}px`)
    dialog.current!.showModal()
  }

  return (
    <>
      {trigger(open)}
      <dialog
        ref={dialog}
        className="menu floating"
        aria-label={label}
        onClick={(event) => event.target === dialog.current && close()}
      >
        <div className="menu-body">
          {head}
          <ul>
            {items.map(({ label, icon, onSelect }) => (
              <li key={label}>
                <button
                  type="button"
                  onClick={() => {
                    close()
                    onSelect()
                  }}
                >
                  {icon}
                  {label}
                </button>
              </li>
            ))}
          </ul>
        </div>
      </dialog>
    </>
  )
}
