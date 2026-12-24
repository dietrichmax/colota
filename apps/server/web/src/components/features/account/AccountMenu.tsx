/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { Me } from "../../../api.ts"
import { LockIcon, PhoneIcon, SignOutIcon } from "../../ui/icons.tsx"
import { Menu } from "../../ui/Menu.tsx"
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
  return (
    <Menu
      label="Account"
      trigger={(open) => (
        <button
          type="button"
          className="pressable account-button"
          aria-haspopup="dialog"
          onClick={(event) => open(event.currentTarget)}
        >
          <span aria-hidden="true">{(me.name || me.email).charAt(0).toUpperCase()}</span>
          <span className="visually-hidden">Account</span>
        </button>
      )}
      head={
        <p className="account-menu-head">
          <span>{me.email}</span>
          <span>{me.role === "admin" ? "Admin" : "User"}</span>
        </p>
      }
      items={[
        ...(onLock ? [{ label: "Lock", icon: <LockIcon />, onSelect: onLock }] : []),
        { label: "Lost a phone?", icon: <PhoneIcon />, onSelect: onLostPhone },
        { label: "Sign out", icon: <SignOutIcon />, onSelect: onSignOut }
      ]}
    />
  )
}
