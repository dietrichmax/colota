/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { type ReactNode, useRef } from "react"
import { useCloseBeside } from "../../hooks/useCloseBeside.ts"
import { CheckIcon } from "./icons.tsx"
import "./Switch.css"
import "./Menu.css"

type MenuItem = {
  label: string
  /** On an item that switches something, it is read out when it changes. */
  sub?: string
  icon: ReactNode
  /** Set on the items of a choice, true on the one that holds. */
  current?: boolean
  /** Set on an item that switches something on or off, which leaves the menu open. */
  on?: boolean
  disabled?: boolean
  onSelect: () => void
}

type Props = {
  label: string
  /** The button that opens the menu, given the function that opens it at the button. */
  trigger: (open: (button: HTMLElement) => void) => ReactNode
  head?: ReactNode
  items: MenuItem[]
}

/** A popover of actions or choices at its button: modal for the focus and Esc, but without a scrim. */
export function Menu({ label, trigger, head, items }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const closeBeside = useCloseBeside(dialog)
  const close = () => dialog.current!.close()

  function open(button: HTMLElement) {
    const box = button.getBoundingClientRect()
    const width = document.documentElement.clientWidth
    dialog.current!.showModal()
    // Above the button, and right of its edge, where it would run off the screen.
    const { offsetWidth, offsetHeight } = dialog.current!
    const below = box.bottom + 8
    const top = below + offsetHeight + 8 <= window.innerHeight ? below : Math.max(8, box.top - offsetHeight - 8)
    dialog.current!.style.setProperty("--anchor-top", `${top}px`)
    dialog.current!.style.setProperty("--anchor-right", `${Math.min(width - box.right, width - offsetWidth - 8)}px`)
  }

  return (
    <>
      {trigger(open)}
      <dialog ref={dialog} className="menu floating" aria-label={label} {...closeBeside}>
        <div className="menu-body">
          {head}
          <ul>
            {items.map(({ label, sub, icon, current, on, disabled, onSelect }, index) => {
              const content = (
                <>
                  {icon}
                  <span className="menu-text">
                    <span>{label}</span>
                    {(sub || on !== undefined) && (
                      <span className="menu-sub" role={on === undefined ? undefined : "status"}>
                        {sub}
                      </span>
                    )}
                  </span>
                </>
              )
              return (
                <li key={index}>
                  {on === undefined ? (
                    <button
                      type="button"
                      className="pressable"
                      aria-pressed={current}
                      disabled={disabled}
                      onClick={() => {
                        close()
                        onSelect()
                      }}
                    >
                      {content}
                      {current && <CheckIcon size={20} />}
                    </button>
                  ) : (
                    <label className="pressable">
                      {content}
                      <input
                        type="checkbox"
                        role="switch"
                        className="switch"
                        aria-label={label}
                        checked={on}
                        onChange={onSelect}
                      />
                    </label>
                  )}
                </li>
              )
            })}
          </ul>
        </div>
      </dialog>
    </>
  )
}
