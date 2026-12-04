/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { useCallback, useEffect, useId, useRef, useState } from "react"
import { cancelInvite, createInvite, type Invite, listInvites } from "../api.ts"
import { Button } from "../components/Button.tsx"
import { Card } from "../components/Card.tsx"
import { ErrorMessage } from "../components/ErrorMessage.tsx"
import { PageHeading } from "../components/PageHeading.tsx"
import { Row, Rows } from "../components/Rows.tsx"
import { inviteLink } from "../inviteLink.ts"

const day = (invite: Invite) =>
  new Date(invite.expiresAt).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" })

export function UsersPage({ onBack }: { onBack: () => void }) {
  const [invites, setInvites] = useState<Invite[] | null>(null)
  const [created, setCreated] = useState<{ id: string; link: string } | null>(null)
  const [copied, setCopied] = useState(false)
  const [busy, setBusy] = useState<"create" | "cancel" | null>(null)
  const [loadFailed, setLoadFailed] = useState(false)
  const [failed, setFailed] = useState<string | null>(null)
  const loads = useRef(0)
  const linkHeading = useRef<HTMLHeadingElement>(null)
  const linkId = useId()

  const load = useCallback(() => {
    const load = ++loads.current
    setLoadFailed(false)
    listInvites().then(
      (list) => load === loads.current && setInvites(list),
      () => load === loads.current && setLoadFailed(true)
    )
  }, [])

  useEffect(load, [load])
  useEffect(() => linkHeading.current?.focus(), [created])

  async function create() {
    setBusy("create")
    setFailed(null)
    try {
      const invite = await createInvite()
      setCreated({ id: invite.id, link: inviteLink(location.origin, invite.token) })
      setCopied(false)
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

  function copy(text: string) {
    navigator.clipboard.writeText(text).then(
      () => setCopied(true),
      () => setFailed("Copying didn't work. Select the link and copy it yourself.")
    )
  }

  return (
    <>
      <PageHeading title="Users" subtitle="Invite people to this server with a link. Each gets their own account." />
      {created && (
        <Card tight aria-labelledby={linkId}>
          <h2 id={linkId} ref={linkHeading} tabIndex={-1}>
            Invite link
          </h2>
          <code className="invite-link">{created.link}</code>
          <p className="card-text">It works once, for 7 days. Copy it now: it isn't shown again.</p>
          <div className="actions">
            <Button onClick={() => copy(created.link)}>{copied ? "Copied" : "Copy link"}</Button>
            <span className="visually-hidden" role="status">
              {copied ? "Link copied" : ""}
            </span>
          </div>
        </Card>
      )}
      {invites && (
        <Rows label="Open invites" titled>
          {invites.length === 0 && <Row label="No open invites" />}
          {invites.map((invite) => (
            <Row key={invite.id} label={`Expires ${day(invite)}`}>
              <Button
                variant="outlined"
                disabled={busy !== null}
                aria-label={`Cancel the invite that expires ${day(invite)}`}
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
        <Button variant="outlined" onClick={onBack}>
          Back
        </Button>
      </div>
    </>
  )
}
