/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { type ReactNode, useEffect } from "react"
import type { Device } from "../../../api.ts"
import { useNewPhone, type Waiting } from "../../../hooks/useNewPhone.ts"
import { Button } from "../../ui/Button.tsx"
import { Card } from "../../ui/Card.tsx"
import { PairingCode } from "./PairingCode.tsx"

type Props = {
  link: string
  waiting: Waiting
  onPaired: (phone: Device) => void
  onNewCode: () => void
  children?: ReactNode
}

export function PairingCard({ link, waiting, onPaired, onNewCode, children }: Props) {
  const phone = useNewPhone(waiting)

  useEffect(() => {
    if (phone && phone !== "expired") onPaired(phone)
  }, [phone, onPaired])

  return (
    <Card tight>
      {phone === "expired" ? (
        <>
          <p className="card-text">The code expired before a phone used it.</p>
          <div className="actions">
            <Button onClick={onNewCode}>New code</Button>
            {children}
          </div>
        </>
      ) : (
        <>
          <PairingCode link={link} until={waiting.until} />
          <p className="card-text" role="status">
            Waiting for the phone…
          </p>
          {children && <div className="actions">{children}</div>}
        </>
      )}
    </Card>
  )
}
