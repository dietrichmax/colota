import assert from "node:assert/strict"
import { test } from "node:test"
import { inviteLink, inviteTokenFrom, takeInviteToken } from "../web/src/inviteLink.ts"

const token = "Qk3x_9-AbCdEfGhIjKlMnOpQrStUvWxYz0123456789"

test("an invite link carries its token in the fragment, which browsers never send to the server", () => {
  const link = new URL(inviteLink("https://colota.example.org", token))

  assert.equal(link.pathname, "/")
  assert.equal(link.search, "")
  assert.equal(inviteTokenFrom(link.hash), token)
})

test("only a fragment that is exactly an invite token opens the invite page", () => {
  assert.equal(inviteTokenFrom(""), null)
  assert.equal(inviteTokenFrom("#invite="), null)
  assert.equal(inviteTokenFrom(`#invite=${token}&next=/evil`), null)
  assert.equal(inviteTokenFrom(`#other=${token}`), null)
  assert.equal(inviteTokenFrom(`#invite=${"a".repeat(64)}`), "a".repeat(64))
  assert.equal(inviteTokenFrom(`#invite=${"a".repeat(65)}`), null)
})

test("taking the token removes it from the address bar and this history entry, so a reload or a shared screen doesn't show it", () => {
  const replaced: string[] = []
  const entries = {
    replaceState: (_data: unknown, _unused: string, url?: string | URL | null) => replaced.push(String(url))
  }

  assert.equal(takeInviteToken({ hash: `#invite=${token}`, pathname: "/", search: "" }, entries), token)
  assert.deepEqual(replaced, ["/"])

  assert.equal(takeInviteToken({ hash: "#somewhere", pathname: "/", search: "" }, entries), null)
  assert.deepEqual(replaced, ["/"])
})
