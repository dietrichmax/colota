/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { Account } from "../../../api/account.ts"
import { TOUCH, useMediaQuery } from "../../../hooks/useMediaQuery.ts"
import { usePhoneCode } from "../../../hooks/usePhoneCode.ts"
import { Button } from "../../ui/Button.tsx"
import { LinkButton } from "../../ui/LinkButton.tsx"
import { QrCode } from "../../ui/QrCode.tsx"
import "./PhoneUnlock.css"

type Props = {
  account: Account
  /** The recording phone's name, as the user named it when pairing. */
  phone: string | null
  /** Resolves with the message to show, or null when it worked. */
  onUnlocked: (recoveryKey: Uint8Array) => Promise<string | null>
}

/**
 * Opens the history here through a phone of the same account, without the password: by a code to scan, or on the phone
 * itself, which can't scan its own screen, by a button that opens Colota.
 */
export function PhoneUnlock({ account, phone, onUnlocked }: Props) {
  const touch = useMediaQuery(TOUCH)
  const { way, state, ask } = usePhoneCode(account, touch ? null : "scan", onUnlocked)

  function open() {
    if (way !== "open" || state.kind === "ended") return ask("open")
    // The code still waits for its answer, so Colota opens with the same one.
    if (state.kind === "waiting") location.href = state.text
  }

  const scan = way === "scan" && (
    <div className="phone-unlock-scan">
      <div className="phone-unlock-code">
        {state.kind === "waiting" && <QrCode text={state.text} label="QR code to sign in with your phone" margin={2} />}
        {state.kind === "ended" && (
          <Button variant="plain" onClick={() => ask("scan")}>
            New code
          </Button>
        )}
      </div>
      <div className="phone-unlock-text">
        {!touch && <p className="phone-unlock-title">Or with your phone</p>}
        <p className="card-text" role="status">
          {state.kind === "ended" ? state.message : `Scan this code with the camera of your ${phone ?? "phone"}.`}
        </p>
      </div>
    </div>
  )

  if (!touch && scan) return <div className="phone-unlock">{scan}</div>

  return (
    <div className="phone-unlock">
      <div>
        <h2>Or without the password</h2>
        <p className="card-text" role="status">
          {way !== "open" || state.kind === "making"
            ? "If Colota is on this phone."
            : state.kind === "ended"
              ? state.message
              : "Confirm in Colota, then come back here. Nothing happens? Install or update Colota."}
        </p>
      </div>
      <div className="actions">
        <Button variant="secondary" onClick={open}>
          Open in Colota
        </Button>
      </div>
      {scan || (
        <p className="side-note">
          Colota runs on another phone? <LinkButton onClick={() => ask("scan")}>Show code</LinkButton>
        </p>
      )}
    </div>
  )
}
