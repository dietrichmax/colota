/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { useEffect, useId, useRef, useState } from "react"
import type { Storage } from "../api/history.ts"
import { cancelInvite, createInvite, listInvites, type User } from "../api/users.ts"
import { UserList } from "../components/features/account/UserList.tsx"
import type { SectionHead } from "../components/features/settings/SettingsHead.tsx"
import { Button } from "../components/ui/Button.tsx"
import { Card } from "../components/ui/Card.tsx"
import { CopyButton } from "../components/ui/CopyButton.tsx"
import { dayOf } from "../utils/dates.ts"
import { ErrorMessage } from "../components/ui/ErrorMessage.tsx"
import { ListRow } from "../components/ui/ListRow.tsx"
import { Rows } from "../components/ui/Rows.tsx"
import { tokenLink } from "../utils/tokenLink.ts"
import { type Load, useFresh, useLoad } from "../hooks/useLoad.ts"

type Props = { email: string; head: SectionHead; users: Load<User[] | null>; storage: Load<Storage> }

export function UsersTab({ email, head, users, storage }: Props) {
  const { data: invites, failed: loadFailed, reload: load } = useLoad(listInvites)
  const [created, setCreated] = useState<{ title: string; text: string; link: string; invite?: string } | null>(null)
  const [busy, setBusy] = useState<"create" | "cancel" | null>(null)
  const [failed, setFailed] = useState<string | null>(null)
  const linkHeading = useRef<HTMLHeadingElement>(null)
  const linkId = useId()
  useFresh(users)
  useFresh(storage)

  useEffect(() => linkHeading.current?.focus(), [created])

  async function create() {
    setBusy("create")
    setFailed(null)
    try {
      const invite = await createInvite()
      setCreated({
        title: "Invite link",
        text: "It works once, for 7 days. Copy it now: it isn't shown again.",
        link: tokenLink(location.origin, { kind: "invite", token: invite.token }),
        invite: invite.id
      })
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
      if (created?.invite === id) setCreated(null)
      load()
    } catch {
      setFailed("Cancelling the invite didn't work. Try again.")
    }
    setBusy(null)
  }

  function resetCreated(user: User, token: string) {
    setCreated({
      title: `Reset link for ${user.name}`,
      text: "It works once, for 1 hour. Copy it now: it isn't shown again.",
      link: tokenLink(location.origin, { kind: "reset", token })
    })
  }

  return (
    <>
      {head({
        action: (
          <Button variant="plain" onClick={create} disabled={busy !== null}>
            {busy === "create" ? "Creating…" : "Create invite link"}
          </Button>
        )
      })}
      {created && (
        <Card tight aria-labelledby={linkId}>
          <h2 id={linkId} ref={linkHeading} tabIndex={-1}>
            {created.title}
          </h2>
          <code className="link-text">{created.link}</code>
          <p className="card-text">{created.text}</p>
          <CopyButton key={created.link} text={created.link} />
        </Card>
      )}
      {failed && <ErrorMessage>{failed}</ErrorMessage>}
      {users.data && (
        <UserList
          email={email}
          users={users.data}
          usage={storage.data?.household ?? undefined}
          onCreated={resetCreated}
        />
      )}
      {users.failed && <ErrorMessage onRetry={users.reload}>Loading the users didn't work.</ErrorMessage>}
      {storage.failed && (
        <ErrorMessage onRetry={storage.reload}>Loading how much each user stores didn't work.</ErrorMessage>
      )}
      {invites && invites.length > 0 && (
        <Rows label="Open invites" titled>
          {invites.map((invite) => (
            <ListRow
              key={invite.id}
              title="Invite link"
              status={`Works once, until ${dayOf(invite.expiresAt)}`}
              actions={
                <Button
                  variant="plain"
                  disabled={busy !== null}
                  aria-label={`Cancel the invite link that works until ${dayOf(invite.expiresAt)}`}
                  onClick={() => cancel(invite.id)}
                >
                  Cancel
                </Button>
              }
            />
          ))}
        </Rows>
      )}
      {loadFailed && <ErrorMessage onRetry={load}>Loading the invites didn't work.</ErrorMessage>}
    </>
  )
}
