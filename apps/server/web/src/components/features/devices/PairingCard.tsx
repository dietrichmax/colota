/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { type ReactNode, useEffect, useState } from "react"
import type { Device } from "../../../api/devices.ts"
import { TOUCH, useMediaQuery } from "../../../hooks/useMediaQuery.ts"
import { useNewPhone, type Waiting } from "../../../hooks/useNewPhone.ts"
import { Button } from "../../ui/Button.tsx"
import { CopyButton } from "../../ui/CopyButton.tsx"
import { LinkButton } from "../../ui/LinkButton.tsx"
import { QrCode } from "../../ui/QrCode.tsx"
import "./PairingCard.css"

type Props = {
  link: string
  waiting: Waiting
  onPaired: (phone: Device) => void
  onNewCode: () => void
  /** How it goes, in place of a line that waits for the phone. */
  children?: ReactNode
}

/** The pairing link as a code to scan. A phone can't scan its own screen, so there it is a button first. */
export function PairingCard({ link, waiting, onPaired, onNewCode, children }: Props) {
  const phone = useNewPhone(waiting)
  const touch = useMediaQuery(TOUCH)
  const [shown, setShown] = useState(false)

  useEffect(() => {
    if (phone && phone !== "expired") onPaired(phone)
  }, [phone, onPaired])

  const until = new Date(waiting.until).toLocaleTimeString(undefined, { timeStyle: "short" })

  if (phone === "expired") {
    return (
      <div className="pairing">
        <div className="pairing-text">
          <p className="card-text">The code expired before a phone used it.</p>
          <div className="actions">
            <Button onClick={onNewCode}>New code</Button>
          </div>
          {children}
        </div>
      </div>
    )
  }

  return (
    <div className="pairing">
      {!touch && <QrCode text={link} label="Pairing code for Colota" />}
      <div className="pairing-text">
        {touch && (
          <a className="button primary" href={link}>
            Open in Colota
          </a>
        )}
        <p className="card-text">
          {touch ? "Works" : "Scan the code with the phone's camera. It works"} once, until {until}.
          {touch && " Nothing happens? Install or update Colota."}
          {touch && !shown && (
            <>
              {" "}
              Colota runs on another phone? <LinkButton onClick={() => setShown(true)}>Show code</LinkButton>
            </>
          )}
        </p>
        {touch && shown && <QrCode text={link} label="Pairing code for Colota" />}
        {(!touch || shown) && <CopyButton text={link} label="Copy link instead" variant="plain" showOnFail />}
        {children ?? (
          <p className="card-text" role="status">
            Waiting for the phone…
          </p>
        )}
      </div>
    </div>
  )
}
