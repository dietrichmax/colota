/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { type ReactNode, useRef } from "react"
import type { Me } from "../api.ts"
import { LockIcon, PhoneIcon, SignOutIcon } from "./icons.tsx"
import "./AccountMenu.css"

type Props = {
  me: Me
  /** Only while the history is unlocked. */
  onLock?: () => void
  onLostPhone: () => void
  onSignOut: () => void
}

/** The round button with the account's initial, opening the account, Lock and Sign out under it. */
export function AccountMenu({ me, onLock, onLostPhone, onSignOut }: Props) {
  const button = useRef<HTMLButtonElement>(null)
  const dialog = useRef<HTMLDialogElement>(null)
  const close = () => dialog.current!.close()

  function open() {
    const box = button.current!.getBoundingClientRect()
    dialog.current!.style.setProperty("--anchor-top", `${box.bottom + 8}px`)
    dialog.current!.style.setProperty("--anchor-right", `${document.documentElement.clientWidth - box.right}px`)
    dialog.current!.showModal()
  }

  const item = (label: string, icon: ReactNode, act: () => void) => (
    <li>
      <button
        type="button"
        onClick={() => {
          close()
          act()
        }}
      >
        {icon}
        {label}
      </button>
    </li>
  )

  return (
    <>
      <button ref={button} type="button" className="account-button" aria-haspopup="dialog" onClick={open}>
        <span aria-hidden="true">{(me.name || me.email).charAt(0).toUpperCase()}</span>
        <span className="visually-hidden">Account</span>
      </button>
      <dialog
        ref={dialog}
        className="account-menu floating"
        aria-label="Account"
        onClick={(event) => event.target === dialog.current && close()}
      >
        <div className="account-menu-body">
          <p className="account-menu-head">
            <span>{me.email}</span>
            <span>{me.role === "admin" ? "Admin" : "User"}</span>
          </p>
          <ul>
            {onLock && item("Lock", <LockIcon />, onLock)}
            {item("Lost a phone?", <PhoneIcon />, onLostPhone)}
            {item("Sign out", <SignOutIcon />, onSignOut)}
          </ul>
        </div>
      </dialog>
    </>
  )
}
