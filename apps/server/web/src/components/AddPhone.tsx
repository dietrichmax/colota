/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { useCallback, useState } from "react"
import { cancelPairing, createPairing, type Device, listDevices } from "../api.ts"
import { loginKey } from "../password/index.ts"
import { passwordMessage } from "../passwordMessage.ts"
import { onlyThisComputer, pairingLink } from "../pairingLink.ts"
import { withLoginKey } from "../signIn.ts"
import type { Waiting } from "../useNewPhone.ts"
import { Button } from "./Button.tsx"
import { Card } from "./Card.tsx"
import { LoopbackNote } from "./LoopbackNote.tsx"
import { PairingCard } from "./PairingCard.tsx"
import { PasswordForm } from "./PasswordForm.tsx"

type Step =
  | { kind: "idle" }
  | { kind: "password" }
  | { kind: "code"; link: string; waiting: Waiting }
  | { kind: "paired"; name: string }

type Props = { email: string; onPaired: () => void }

export function AddPhone({ email, onPaired }: Props) {
  const [step, setStep] = useState<Step>({ kind: "idle" })

  const paired = useCallback(
    (phone: Device) => {
      setStep({ kind: "paired", name: phone.name })
      onPaired()
    },
    [onPaired]
  )

  if (onlyThisComputer(location.hostname)) return <LoopbackNote />

  async function create(password: string): Promise<string | null> {
    // Listed before the code exists, so no phone can pair in between and count as known.
    const known = await listDevices().catch(() => null)
    if (!known) return passwordMessage({ kind: "failed" }, "Creating the code")
    const result = await withLoginKey(email, password, loginKey, createPairing)
    if (result.kind !== "ok") return passwordMessage(result, "Creating the code")
    const waiting = { known: new Set(known.map((device) => device.id)), until: result.until }
    setStep({ kind: "code", link: pairingLink(location.origin, result.code), waiting })
    return null
  }

  switch (step.kind) {
    case "idle":
      return (
        <div className="actions">
          <Button onClick={() => setStep({ kind: "password" })}>Add a phone</Button>
        </div>
      )
    case "password":
      return (
        <Card tight>
          <h2>Add a phone</h2>
          <p className="card-text">Enter your password to show a code the phone can pair with.</p>
          <PasswordForm
            email={email}
            submit="Show code"
            busy="Creating…"
            onSubmit={create}
            onCancel={() => setStep({ kind: "idle" })}
          />
        </Card>
      )
    case "code":
      return (
        <PairingCard
          link={step.link}
          waiting={step.waiting}
          onPaired={paired}
          onNewCode={() => setStep({ kind: "password" })}
        >
          <Button
            variant="outlined"
            onClick={() => {
              cancelPairing()
              setStep({ kind: "idle" })
            }}
          >
            Cancel
          </Button>
        </PairingCard>
      )
    case "paired":
      return (
        <Card tight>
          <h2>Add a phone</h2>
          <p role="status">{step.name} is paired.</p>
          <div className="actions">
            <Button onClick={() => setStep({ kind: "idle" })}>Done</Button>
          </div>
        </Card>
      )
  }
}
