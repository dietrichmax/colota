/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { type ReactNode, useState } from "react"
import type { Me } from "../../../api.ts"
import { Button } from "../../ui/Button.tsx"
import { Rows } from "../../ui/Rows.tsx"
import { ChangeLoginDialog } from "./ChangeLoginDialog.tsx"
import { ChangeNameDialog } from "./ChangeNameDialog.tsx"
import "./AccountSection.css"

type Props = {
  me: Me
  onRenamed: () => void
  onLoginChanged: (email: string) => Promise<void>
  onSignedOut: () => void
}

type Change = "name" | "email" | "password"

function AccountRow(props: {
  label: string
  hint?: string
  action: string
  onAction: () => void
  children: ReactNode
}) {
  return (
    <div className="row sign-in-row">
      <span className="sign-in-label">{props.label}</span>
      <span className="sign-in-value">
        {props.children}
        {props.hint && <span className="sign-in-hint">{props.hint}</span>}
      </span>
      <Button variant="plain" aria-label={`${props.action} ${props.label.toLowerCase()}`} onClick={props.onAction}>
        {props.action}
      </Button>
    </div>
  )
}

/** Who the account is, and its name, email and password with a way to change each. */
export function AccountSection({ me, onRenamed, onLoginChanged, onSignedOut }: Props) {
  const [change, setChange] = useState<Change | null>(null)
  const close = () => setChange(null)

  return (
    <>
      <section className="card account-you" aria-label="You">
        <span className="account-initial" aria-hidden="true">
          {(me.name || me.email).charAt(0).toUpperCase()}
        </span>
        <span className="account-who">
          <span className="account-name">{me.name}</span>
          <span className="account-email">{me.email}</span>
        </span>
        <span className="account-role">{me.role === "admin" ? "Admin" : "User"}</span>
      </section>
      <Rows label="Sign-in" titled>
        <AccountRow label="Name" action="Edit" onAction={() => setChange("name")}>
          {me.name}
        </AccountRow>
        <AccountRow label="Email" action="Change" onAction={() => setChange("email")}>
          {me.email}
        </AccountRow>
        <AccountRow
          label="Password"
          hint="Changing it keeps your history readable."
          action="Change"
          onAction={() => setChange("password")}
        >
          <span aria-hidden="true">••••••••••••</span>
          <span className="visually-hidden">Set</span>
        </AccountRow>
      </Rows>
      {change === "name" && (
        <ChangeNameDialog name={me.name} onSaved={onRenamed} onClose={close} onSignedOut={onSignedOut} />
      )}
      {(change === "email" || change === "password") && (
        <ChangeLoginDialog
          field={change}
          email={me.email}
          onChanged={onLoginChanged}
          onClose={close}
          onSignedOut={onSignedOut}
        />
      )}
    </>
  )
}
