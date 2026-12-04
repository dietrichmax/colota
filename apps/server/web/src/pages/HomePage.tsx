/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { useState } from "react"
import { logOut, type Me } from "../api.ts"
import { Button } from "../components/Button.tsx"
import { Card } from "../components/Card.tsx"
import { ErrorMessage } from "../components/ErrorMessage.tsx"
import { PageHeading } from "../components/PageHeading.tsx"

type Props = { me: Me; onSignedOut: () => void; onUsers: () => void; onHistory: () => void }

export function HomePage({ me, onSignedOut, onUsers, onHistory }: Props) {
  const [failed, setFailed] = useState(false)

  function signOut() {
    logOut().then(onSignedOut, () => setFailed(true))
  }

  return (
    <>
      <PageHeading title={`Hello, ${me.name}`} />
      <Card>
        <p>Signed in as {me.email}.</p>
        {failed && <ErrorMessage>Signing out didn't work. Try again.</ErrorMessage>}
        <div className="actions">
          <Button onClick={onHistory}>History</Button>
          {me.role === "admin" && <Button onClick={onUsers}>Users</Button>}
          <Button variant="outlined" onClick={signOut}>
            Sign out
          </Button>
        </div>
      </Card>
    </>
  )
}
