/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { useState } from "react"
import type { Me } from "../../../api/request.ts"
import { Button } from "../../ui/Button.tsx"
import { Row, Rows } from "../../ui/Rows.tsx"
import { BrowserList } from "./BrowserList.tsx"
import type { SectionHead } from "../settings/SettingsHead.tsx"
import { ChangeLoginDialog } from "./ChangeLoginDialog.tsx"
import { ChangeNameDialog } from "./ChangeNameDialog.tsx"

type Props = {
  me: Me
  head: SectionHead
  onRenamed: () => void
  onLoginChanged: (email: string) => Promise<void>
  onLockHere: () => Promise<void>
}

/** The account's name, email and password with a way to change each, and the browsers signed in to it. */
export function AccountSection({ me, head, onRenamed, onLoginChanged, onLockHere }: Props) {
  const [change, setChange] = useState<"name" | "email" | "password" | null>(null)
  // The change signs out every other browser.
  const [loginChanges, setLoginChanges] = useState(0)
  const close = () => setChange(null)

  async function loginChanged(email: string) {
    await onLoginChanged(email)
    setLoginChanges((changes) => changes + 1)
  }

  return (
    <>
      {head()}
      <Rows label="Sign-in">
        <Row label="Name">
          <span className="row-value">{me.name}</span>
          <Button variant="plain" aria-label="Edit name" onClick={() => setChange("name")}>
            Edit
          </Button>
        </Row>
        <Row label="Email">
          <span className="row-value">{me.email}</span>
          <Button variant="plain" aria-label="Change email" onClick={() => setChange("email")}>
            Change
          </Button>
        </Row>
        <Row label="Password">
          <span aria-hidden="true">••••••••••••</span>
          <Button variant="plain" aria-label="Change password" onClick={() => setChange("password")}>
            Change
          </Button>
        </Row>
        <Row label="Role">{me.role === "admin" ? "Admin" : "User"}</Row>
      </Rows>
      <BrowserList key={loginChanges} onLockHere={onLockHere} />
      {change === "name" && <ChangeNameDialog name={me.name} onSaved={onRenamed} onClose={close} />}
      {(change === "email" || change === "password") && (
        <ChangeLoginDialog field={change} email={me.email} onChanged={loginChanged} onClose={close} />
      )}
    </>
  )
}
