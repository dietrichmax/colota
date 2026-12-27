/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { type ReactNode, useLayoutEffect, useRef, useState } from "react"
import { Dialog } from "./Dialog.tsx"
import { PasswordForm } from "./PasswordForm.tsx"

type Props = {
  title: string
  text?: string
  email: string
  submit: string
  busy: string
  danger?: boolean
  /** Resolves with the message to show, or null when it worked, which closes the dialog. */
  onSubmit: (password: string) => Promise<string | null>
  onClose: () => void
  /** Fields above the password. */
  children?: ReactNode
}

/** Asks for the password before it does something. Open while mounted. */
export function PasswordDialog({ title, text, email, submit, busy, danger, onSubmit, onClose, children }: Props) {
  const ref = useRef<HTMLDialogElement>(null)
  const [working, setWorking] = useState(false)

  useLayoutEffect(() => ref.current?.showModal(), [])

  async function send(password: string): Promise<string | null> {
    setWorking(true)
    const problem = await onSubmit(password)
    setWorking(false)
    if (problem === null) ref.current?.close()
    return problem
  }

  return (
    <Dialog ref={ref} title={title} subtitle={text} busy={working} onClose={onClose}>
      <PasswordForm
        email={email}
        submit={submit}
        busy={busy}
        danger={danger}
        onSubmit={send}
        onCancel={() => ref.current?.close()}
      >
        {children}
      </PasswordForm>
    </Dialog>
  )
}
