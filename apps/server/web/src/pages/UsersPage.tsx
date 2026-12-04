/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { useEffect, useId, useRef, useState } from "react"
import { cancelInvite, createInvite, listInvites } from "../api.ts"
import { Button } from "../components/Button.tsx"
import { Card } from "../components/Card.tsx"
import { CopyButton } from "../components/CopyButton.tsx"
import { dayOf } from "../components/dates.ts"
import { ErrorMessage } from "../components/ErrorMessage.tsx"
import { PageHeading } from "../components/PageHeading.tsx"
import { Row, Rows } from "../components/Rows.tsx"
import { inviteLink } from "../inviteLink.ts"
import { useLoad } from "../useLoad.ts"

export function UsersPage() {
  const { data: invites, failed: loadFailed, reload: load } = useLoad(listInvites)
  const [created, setCreated] = useState<{ id: string; link: string } | null>(null)
  const [busy, setBusy] = useState<"create" | "cancel" | null>(null)
  const [failed, setFailed] = useState<string | null>(null)
  const linkHeading = useRef<HTMLHeadingElement>(null)
  const linkId = useId()

  useEffect(() => linkHeading.current?.focus(), [created])

  async function create() {
    setBusy("create")
    setFailed(null)
    try {
      const invite = await createInvite()
      setCreated({ id: invite.id, link: inviteLink(location.origin, invite.token) })
      load()
    } catch {
      setFailed("Creating the invite link didn't work. Try again.")
    }
    setBusy(null)
  }

  async function cancel(id: string) {
    setBusy("cancel")
    setFailed(null)
    try {
      await cancelInvite(id)
      if (created?.id === id) setCreated(null)
      load()
    } catch {
      setFailed("Cancelling the invite didn't work. Try again.")
    }
    setBusy(null)
  }

  return (
    <>
      <PageHeading title="Users" subtitle="Invite people to this server with a link. Each gets their own account." />
      {created && (
        <Card tight aria-labelledby={linkId}>
          <h2 id={linkId} ref={linkHeading} tabIndex={-1}>
            Invite link
          </h2>
          <code className="link-text">{created.link}</code>
          <p className="card-text">It works once, for 7 days. Copy it now: it isn't shown again.</p>
          <CopyButton key={created.link} text={created.link} />
        </Card>
      )}
      {invites && (
        <Rows label="Open invites" titled>
          {invites.length === 0 && <Row label="No open invites" />}
          {invites.map((invite) => (
            <Row key={invite.id} label={`Expires ${dayOf(invite.expiresAt)}`}>
              <Button
                variant="outlined"
                disabled={busy !== null}
                aria-label={`Cancel the invite that expires ${dayOf(invite.expiresAt)}`}
                onClick={() => cancel(invite.id)}
              >
                Cancel
              </Button>
            </Row>
          ))}
        </Rows>
      )}
      {loadFailed && (
        <ErrorMessage>
          Loading the invites didn't work.{" "}
          <Button variant="outlined" onClick={load}>
            Try again
          </Button>
        </ErrorMessage>
      )}
      {failed && <ErrorMessage>{failed}</ErrorMessage>}
      <div className="actions">
        <Button onClick={create} disabled={busy !== null}>
          {busy === "create" ? "Creating…" : "Create invite link"}
        </Button>
      </div>
    </>
  )
}
