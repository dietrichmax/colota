/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { ReactNode } from "react"
import { Button } from "../components/ui/Button.tsx"
import { Header } from "../components/ui/Header.tsx"
import { PageHeading } from "../components/ui/PageHeading.tsx"
import { NOT_SET_UP } from "../history/unlock.ts"

type Props = {
  /** Whether a phone created the account's keys, so only the password is missing on it. */
  hasKeys: boolean
  /** On a phone, beside the logo. */
  accountMenu: ReactNode
  onAddPhone: () => void
  onCheck: () => void
}

/** In place of the history while no password can open it. */
export function NoHistoryPage({ hasKeys, accountMenu, onAddPhone, onCheck }: Props) {
  return (
    <div className="no-history gate">
      <Header>{accountMenu}</Header>
      {hasKeys ? (
        <PageHeading title="Set up your password on the phone" subtitle={NOT_SET_UP} />
      ) : (
        <PageHeading
          title="Connect your phone"
          subtitle="Your history comes from Colota on your phone. Pairing it creates the keys that encrypt your history."
        />
      )}
      <div className="actions">
        {hasKeys ? <Button onClick={onCheck}>Check again</Button> : <Button onClick={onAddPhone}>Add a phone</Button>}
      </div>
    </div>
  )
}
