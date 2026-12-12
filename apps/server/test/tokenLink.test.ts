import assert from "node:assert/strict"
import { test } from "node:test"
import { takeToken, tokenFrom, tokenLink } from "../web/src/utils/tokenLink.ts"

const token = "Qk3x_9-AbCdEfGhIjKlMnOpQrStUvWxYz0123456789"

test("an invite or reset link carries its token in the fragment, which browsers never send to the server", () => {
  for (const kind of ["invite", "reset"] as const) {
    const link = new URL(tokenLink("https://colota.example.org", { kind, token }))

    assert.equal(link.pathname, "/")
    assert.equal(link.search, "")
    assert.deepEqual(tokenFrom(link.hash), { kind, token })
  }
})

test("only a fragment that is exactly an invite or reset token opens its page", () => {
  assert.equal(tokenFrom(""), null)
  assert.equal(tokenFrom("#invite="), null)
  assert.equal(tokenFrom(`#invite=${token}&next=/evil`), null)
  assert.equal(tokenFrom(`#reset=${token}#invite=${token}`), null)
  assert.equal(tokenFrom(`#other=${token}`), null)
  assert.deepEqual(tokenFrom(`#invite=${"a".repeat(64)}`), { kind: "invite", token: "a".repeat(64) })
  assert.equal(tokenFrom(`#reset=${"a".repeat(65)}`), null)
})

test("taking the token removes it from the address bar and this history entry, so a reload or a shared screen doesn't show it", () => {
  const replaced: string[] = []
  const entries = {
    replaceState: (_data: unknown, _unused: string, url?: string | URL | null) => replaced.push(String(url))
  }

  assert.deepEqual(takeToken({ hash: `#reset=${token}`, pathname: "/", search: "" }, entries), {
    kind: "reset",
    token
  })
  assert.deepEqual(replaced, ["/"])

  assert.equal(takeToken({ hash: "#somewhere", pathname: "/", search: "" }, entries), null)
  assert.deepEqual(replaced, ["/"])
})
