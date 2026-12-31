/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { type FormEvent, useCallback, useEffect, useRef, useState } from "react"
import { acceptInvite, type AcceptResult, checkInvite } from "../api/users.ts"
import { AccountFields, readAccount } from "../components/features/account/AccountFields.tsx"
import { Button } from "../components/ui/Button.tsx"
import { ErrorMessage } from "../components/ui/ErrorMessage.tsx"
import { LinkButton } from "../components/ui/LinkButton.tsx"
import { Note } from "../components/ui/Note.tsx"
import { PageHeading } from "../components/ui/PageHeading.tsx"
import { useLoad } from "../hooks/useLoad.ts"
import { loginKey } from "../password/index.ts"
import { isShortPassword, SHORT_PASSWORD_MESSAGE } from "../password/rules.ts"
import { withLoginKey } from "../utils/signIn.ts"
import { tooManyAttempts } from "../utils/tooManyAttempts.ts"

function messageFor(result: Exclude<AcceptResult, { kind: "ok" | "gone" }>, failed: string): string {
  switch (result.kind) {
    case "emailTaken":
      return "This email already has an account on this server. Sign in instead."
    case "limited":
      return tooManyAttempts(result.retryAfterSeconds)
    case "failed":
      return `${failed} didn't work. Try again.`
  }
}

type Props = { token: string; signedInAs?: string; onDone: () => void; onCancel: () => void }

export function AcceptInvitePage({ token, signedInAs, onDone, onCancel }: Props) {
  // Over plain HTTP the form only says that it needs HTTPS, so the token stays in the browser.
  const check = useCallback(
    async () => (window.isSecureContext ? checkInvite(token) : { kind: "ok" as const }),
    [token]
  )
  const { data: checked, reload } = useLoad(check)
  const [gone, setGone] = useState(false)
  const found = gone ? { kind: "gone" as const } : checked
  const heading = useRef<HTMLHeadingElement>(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)

  useEffect(() => heading.current?.focus(), [found?.kind])

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const { name, email, password } = readAccount(event.currentTarget)
    if (isShortPassword(password)) {
      setMessage(SHORT_PASSWORD_MESSAGE)
      return
    }
    setBusy(true)
    setMessage(null)
    const result = await withLoginKey(email, password, loginKey, (key) =>
      acceptInvite({ token, name, email, loginKey: key })
    )
    setBusy(false)
    if (result.kind === "ok") onDone()
    else if (result.kind === "gone") setGone(true)
    else setMessage(messageFor(result, "Creating the account"))
  }

  if (!found) return null

  if (found.kind === "gone") {
    return (
      <>
        <PageHeading
          ref={heading}
          title="This invite link doesn't work anymore"
          subtitle={`A link works once and for 7 days. Ask an admin of ${location.host} for a new one.`}
        />
        {signedInAs ? (
          <div className="actions">
            <Button onClick={onCancel}>Close</Button>
          </div>
        ) : (
          <p className="subtitle">
            Already created your account? <LinkButton onClick={onCancel}>Sign in</LinkButton>
          </p>
        )}
      </>
    )
  }

  if (found.kind !== "ok") {
    return (
      <>
        <PageHeading ref={heading} title="Join Colota Server" />
        <ErrorMessage>{messageFor(found, "Opening the invite link")}</ErrorMessage>
        <div className="actions">
          <Button onClick={reload}>Try again</Button>
          <Button variant="plain" onClick={onCancel}>
            Close
          </Button>
        </div>
      </>
    )
  }

  return (
    <form className="content" onSubmit={submit}>
      <PageHeading
        ref={heading}
        title="Join Colota Server"
        subtitle={
          <>
            You were invited to <strong>{location.host}</strong>.<br />
            Create your account.
          </>
        }
      />
      {!window.isSecureContext && (
        <ErrorMessage>Creating an account needs HTTPS. Open the link through your HTTPS address.</ErrorMessage>
      )}
      {signedInAs && (
        <Note>This browser is signed in as {signedInAs}. Continuing signs it in to the new account instead.</Note>
      )}
      <AccountFields />
      {message && <ErrorMessage>{message}</ErrorMessage>}
      <div className="actions">
        <Button type="submit" disabled={busy || !window.isSecureContext}>
          {busy ? "Creating account…" : "Create account"}
        </Button>
        <Button variant="plain" onClick={onCancel} disabled={busy}>
          Cancel
        </Button>
      </div>
    </form>
  )
}
