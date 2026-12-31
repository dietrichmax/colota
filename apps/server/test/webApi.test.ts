import assert from "node:assert/strict"
import { test, type TestContext } from "node:test"
import { setImmediate } from "node:timers/promises"
import {
  changeLogin,
  fetchWrappedKey,
  forgetKeptKey,
  listSessions,
  logIn,
  logOut,
  readAccount,
  readKeptKey,
  readUnlockAnswer,
  rename,
  signOutSession,
  storeKeptKey
} from "../web/src/api/account.ts"
import { saveSchedule, startBackup, startRestore } from "../web/src/api/backups.ts"
import { cancelPairing, createPairing, listDevices, listLiveLinks, removeDevice } from "../web/src/api/devices.ts"
import {
  createImport,
  emptyTrash,
  moveToTrash,
  readDays,
  readList,
  readPointDays,
  restoreTrash,
  uploadImportBatch,
  writeList
} from "../web/src/api/history.ts"
import { deleteMapLayer, storeBasemap } from "../web/src/api/map.ts"
import { onSessionEnd, readMe, RequestError } from "../web/src/api/request.ts"
import {
  checkMail,
  checkUpload,
  listSetupBackups,
  readSetupStatus,
  setUp,
  startSetupRestore
} from "../web/src/api/setup.ts"
import {
  acceptInvite,
  checkInvite,
  cancelInvite,
  createInvite,
  createPasswordReset,
  listInvites,
  listUsers,
  readResetEmail,
  requestReset,
  resetPassword
} from "../web/src/api/users.ts"

function answer(t: TestContext, response: Response | Error) {
  const calls: { url: string; init?: RequestInit }[] = []
  t.mock.method(globalThis, "fetch", async (url: string, init?: RequestInit) => {
    calls.push({ url, init })
    if (response instanceof Error) throw response
    return response
  })
  return calls
}

const anna = { name: "Anna", email: "anna@example.com", role: "admin" }

test("without a session the page shows the login, and a server fault is not mistaken for one", async (t) => {
  answer(t, new Response(null, { status: 401 }))
  assert.equal(await readMe(), null)

  t.mock.restoreAll()
  answer(t, new Response(null, { status: 500 }))
  await assert.rejects(readMe())

  t.mock.restoreAll()
  answer(t, Response.json(anna))
  assert.deepEqual(await readMe(), anna)
})

test("a login sends the email and password as JSON to /api/login", async (t) => {
  const calls = answer(t, new Response(null, { status: 204 }))

  assert.deepEqual(await logIn("anna@example.com", "correct horse battery"), { kind: "ok" })

  assert.equal(calls[0].url, "/api/login")
  assert.equal(calls[0].init?.method, "POST")
  assert.deepEqual(JSON.parse(String(calls[0].init?.body)), {
    email: "anna@example.com",
    password: "correct horse battery"
  })
})

test("a refused login tells a wrong password from a limit, so the page can say how long to wait", async (t) => {
  answer(t, new Response(null, { status: 401 }))
  assert.deepEqual(await logIn("anna@example.com", "wrong"), { kind: "wrong" })

  t.mock.restoreAll()
  answer(t, new Response(null, { status: 429, headers: { "retry-after": "840" } }))
  assert.deepEqual(await logIn("anna@example.com", "wrong"), { kind: "limited", retryAfterSeconds: 840 })

  t.mock.restoreAll()
  answer(t, new Response(null, { status: 429 }))
  assert.deepEqual(await logIn("anna@example.com", "wrong"), { kind: "limited", retryAfterSeconds: 60 })

  t.mock.restoreAll()
  answer(t, new Response(null, { status: 503 }))
  assert.deepEqual(await logIn("anna@example.com", "wrong"), { kind: "failed" })

  t.mock.restoreAll()
  answer(t, new TypeError("Failed to fetch"))
  assert.deepEqual(await logIn("anna@example.com", "wrong"), { kind: "failed" })
})

test("a logout of a session that had already ended still signs the page out, a failed one doesn't", async (t) => {
  answer(t, new Response(null, { status: 401 }))
  await logOut()

  t.mock.restoreAll()
  answer(t, new Response(null, { status: 500 }))
  await assert.rejects(logOut())
})

test("a server fault on the setup status is not mistaken for a set-up server", async (t) => {
  answer(t, new Response(null, { status: 500 }))
  await assert.rejects(readSetupStatus())
})

test("setup sends the token only when one was typed, and tells each refusal apart", async (t) => {
  const account = { name: "Anna", email: "anna@example.com", loginKey: "key" }
  const calls = answer(t, new Response(null, { status: 204 }))
  assert.deepEqual(await setUp(account), { kind: "ok" })
  assert.equal(calls[0].url, "/api/setup")
  assert.deepEqual(JSON.parse(String(calls[0].init?.body)), {
    name: "Anna",
    email: "anna@example.com",
    password: "key"
  })

  t.mock.restoreAll()
  const withToken = answer(t, new Response(null, { status: 403 }))
  assert.deepEqual(await setUp({ ...account, token: "secret" }), { kind: "wrongToken" })
  assert.equal(JSON.parse(String(withToken[0].init?.body)).token, "secret")

  const answers: [Response | Error, object][] = [
    [new Response(null, { status: 409 }), { kind: "busy" }],
    [
      new Response(null, { status: 429, headers: { "retry-after": "120" } }),
      { kind: "limited", retryAfterSeconds: 120 }
    ],
    [new Response(null, { status: 400 }), { kind: "failed" }],
    [new TypeError("Failed to fetch"), { kind: "failed" }]
  ]
  for (const [response, result] of answers) {
    t.mock.restoreAll()
    answer(t, response)
    assert.deepEqual(await setUp(account), result)
  }
})

test("the setup's backup list and restore send the token only when one was typed, and a running restore is no lost file", async (t) => {
  const backups = { dir: "/backups", files: [], problem: null, restore: null }
  const list = answer(t, Response.json(backups))
  assert.deepEqual(await listSetupBackups(""), { kind: "ok", backups })
  assert.equal(list[0].url, "/api/setup/backups")
  assert.deepEqual(JSON.parse(String(list[0].init?.body)), {})

  t.mock.restoreAll()
  const withToken = answer(t, new Response(null, { status: 403 }))
  assert.deepEqual(await listSetupBackups("secret"), { kind: "wrongToken" })
  assert.deepEqual(JSON.parse(String(withToken[0].init?.body)), { token: "secret" })

  t.mock.restoreAll()
  const start = answer(t, new Response(null, { status: 202 }))
  assert.deepEqual(await startSetupRestore("colota-1.backup", "secret"), { kind: "ok" })
  assert.equal(start[0].url, "/api/setup/restore")
  assert.deepEqual(JSON.parse(String(start[0].init?.body)), { name: "colota-1.backup", token: "secret" })

  const answers: [Response, object][] = [
    [new Response(null, { status: 404 }), { kind: "gone" }],
    [new Response(null, { status: 409 }), { kind: "busy" }],
    [new Response(null, { status: 429, headers: { "retry-after": "30" } }), { kind: "limited", retryAfterSeconds: 30 }]
  ]
  for (const [response, result] of answers) {
    t.mock.restoreAll()
    answer(t, response)
    assert.deepEqual(await startSetupRestore("colota-1.backup", ""), result)
  }
})

test("accepting an invite sends the login key as the password and tells each refusal apart", async (t) => {
  const invite = { token: "invite-token", name: "Ben", email: "ben@example.com", loginKey: "key" }
  const calls = answer(t, new Response(null, { status: 204 }))
  assert.deepEqual(await acceptInvite(invite), { kind: "ok" })
  assert.equal(calls[0].url, "/api/invites/accept")
  assert.deepEqual(JSON.parse(String(calls[0].init?.body)), {
    token: "invite-token",
    name: "Ben",
    email: "ben@example.com",
    password: "key"
  })

  const answers: [Response | Error, object][] = [
    [new Response(null, { status: 404 }), { kind: "gone" }],
    [new Response(null, { status: 409 }), { kind: "emailTaken" }],
    [
      new Response(null, { status: 429, headers: { "retry-after": "300" } }),
      { kind: "limited", retryAfterSeconds: 300 }
    ],
    [new Response(null, { status: 400 }), { kind: "failed" }],
    [new TypeError("Failed to fetch"), { kind: "failed" }]
  ]
  for (const [response, result] of answers) {
    t.mock.restoreAll()
    answer(t, response)
    assert.deepEqual(await acceptInvite(invite), result)
  }
})

test("checking an invite link reports a dead link, a limit and a failed request", async (t) => {
  const calls = answer(t, new Response(null, { status: 204 }))
  assert.deepEqual(await checkInvite("invite-token"), { kind: "ok" })
  assert.equal(calls[0].url, "/api/invites/check")
  assert.deepEqual(JSON.parse(String(calls[0].init?.body)), { token: "invite-token" })

  const answers: [Response | Error, object][] = [
    [new Response(null, { status: 404 }), { kind: "gone" }],
    [
      new Response(null, { status: 429, headers: { "retry-after": "300" } }),
      { kind: "limited", retryAfterSeconds: 300 }
    ],
    [new Response(null, { status: 500 }), { kind: "failed" }],
    [new TypeError("Failed to fetch"), { kind: "failed" }]
  ]
  for (const [response, result] of answers) {
    t.mock.restoreAll()
    answer(t, response)
    assert.deepEqual(await checkInvite("invite-token"), result)
  }
})

test("cancelling an invite that expired or was used meanwhile still counts as cancelled, a server fault doesn't", async (t) => {
  const calls = answer(t, new Response(null, { status: 404 }))
  await cancelInvite("0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b")
  assert.equal(calls[0].url, "/api/invites/0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b")
  assert.equal(calls[0].init?.method, "DELETE")

  t.mock.restoreAll()
  answer(t, new Response(null, { status: 500 }))
  await assert.rejects(cancelInvite("0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b"))
})

test("a pairing code ends ten minutes after the server made it, by this browser's clock even when it runs ahead", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-04T12:30:00Z") })
  const calls = answer(
    t,
    Response.json(
      { code: "c0de", expiresAt: "2026-12-04T12:10:00.000Z" },
      { status: 201, headers: { date: "Fri, 04 Dec 2026 12:00:00 GMT" } }
    )
  )

  assert.deepEqual(await createPairing("key"), { kind: "ok", code: "c0de", until: Date.parse("2026-12-04T12:40:00Z") })
  assert.equal(calls[0].url, "/api/pairings")
  assert.deepEqual(JSON.parse(String(calls[0].init?.body)), { password: "key" })
})

test("creating a pairing code or removing a phone tells a wrong password from a limit, and a phone already gone counts as removed", async (t) => {
  answer(t, new Response(null, { status: 403 }))
  assert.deepEqual(await createPairing("key"), { kind: "wrong" })

  t.mock.restoreAll()
  answer(t, new Response(null, { status: 429, headers: { "retry-after": "120" } }))
  assert.deepEqual(await createPairing("key"), { kind: "limited", retryAfterSeconds: 120 })

  t.mock.restoreAll()
  const calls = answer(t, new Response(null, { status: 404 }))
  assert.deepEqual(await removeDevice("a/b", "key"), { kind: "ok" })
  assert.equal(calls[0].url, "/api/devices/a%2Fb")
  assert.equal(calls[0].init?.method, "DELETE")
  assert.deepEqual(JSON.parse(String(calls[0].init?.body)), { password: "key" })

  t.mock.restoreAll()
  answer(t, new Error("offline"))
  assert.deepEqual(await removeDevice("a", "key"), { kind: "failed" })
})

test("an answer that isn't the code, such as a proxy's error page, ends as failed instead of a busy button", async (t) => {
  answer(t, new Response("<html>bad gateway</html>", { status: 200 }))
  assert.deepEqual(await createPairing("key"), { kind: "failed" })
})

test("cancelling a pairing code deletes it, and a failed cancel doesn't stop the page, since the code ends anyway", async (t) => {
  const calls = answer(t, new Response(null, { status: 204 }))
  await cancelPairing()
  assert.equal(calls[0].url, "/api/pairings")
  assert.equal(calls[0].init?.method, "DELETE")

  t.mock.restoreAll()
  answer(t, new Error("offline"))
  await cancelPairing()
})

test("the calendar reads the days of a month in one request and without their blocks", async (t) => {
  const day = (date: string) => ({ day: Date.parse(date) / 86_400_000, inventory: [{ hash: "a" }] })
  const calls = answer(t, Response.json({ days: [day("2024-02-01"), day("2024-02-29")], next: null }))

  assert.deepEqual([...(await readPointDays("2024-02-01"))], ["2024-02-01", "2024-02-29"])
  assert.deepEqual(
    calls.map(({ url }) => url),
    ["/api/days?from=19754&to=19782&blocks=false"]
  )
})

test("a refused read of the days keeps its status and a limit's wait, which the day page names", async (t) => {
  answer(t, new Response(null, { status: 503 }))
  await assert.rejects(
    readDays(10, 14),
    (error) => error instanceof RequestError && error.status === 503 && error.retryAfterSeconds === null
  )

  t.mock.restoreAll()
  answer(t, new Response(null, { status: 429, headers: { "retry-after": "840" } }))
  await assert.rejects(readDays(10, 14), (error) => error instanceof RequestError && error.retryAfterSeconds === 840)
})

test("a refused read keeps the server's problem details and error ID, but nothing from a proxy's page", async (t) => {
  const problem = { title: "Internal Server Error", status: 500, detail: 7, errorId: "0a1b2c3d" }
  answer(
    t,
    new Response(JSON.stringify(problem), { status: 500, headers: { "content-type": "application/problem+json" } })
  )
  await assert.rejects(
    readDays(10, 14),
    (error) =>
      error instanceof RequestError &&
      error.request === "GET /api/days" &&
      JSON.stringify(error.problem) === JSON.stringify({ title: "Internal Server Error", errorId: "0a1b2c3d" })
  )

  t.mock.restoreAll()
  answer(t, Response.json({ title: "Bad Gateway", errorId: "proxy" }, { status: 502 }))
  await assert.rejects(
    readDays(10, 14),
    (error) => error instanceof RequestError && Object.keys(error.problem).length === 0
  )

  t.mock.restoreAll()
  answer(t, new Response("{ broken", { status: 500, headers: { "content-type": "application/problem+json" } }))
  await assert.rejects(
    readDays(10, 14),
    (error) => error instanceof RequestError && error.status === 500 && Object.keys(error.problem).length === 0
  )
})

test("only a rejected fetch counts as no response; an unusable 200 keeps its status and the error's name", async (t) => {
  answer(t, new TypeError("Failed to fetch"))
  await assert.rejects(readDays(10, 14), (error) => error instanceof RequestError && error.status === null)

  t.mock.restoreAll()
  answer(
    t,
    new Response("<html>Sign in to the proxy</html>", { status: 200, headers: { "content-type": "text/html" } })
  )
  await assert.rejects(
    readDays(10, 14),
    (error) => error instanceof RequestError && error.status === 200 && error.errorName === "SyntaxError"
  )

  t.mock.restoreAll()
  answer(t, Response.json({ days: [{ day: 10 }], next: null }))
  await assert.rejects(
    readDays(10, 14),
    (error) => error instanceof RequestError && error.status === 200 && error.errorName === "TypeError"
  )
})

test("signing out a browser that is already gone counts as done, a server fault doesn't", async (t) => {
  const calls = answer(t, new Response(null, { status: 204 }))
  await signOutSession("0193a3f1-0000-7000-8000-000000000000")
  assert.deepEqual(
    calls.map(({ url, init }) => [init?.method, url]),
    [["DELETE", "/api/sessions/0193a3f1-0000-7000-8000-000000000000"]]
  )

  t.mock.restoreAll()
  answer(t, new Response(null, { status: 404 }))
  await signOutSession("x")

  t.mock.restoreAll()
  answer(t, new Response(null, { status: 500 }))
  await assert.rejects(signOutSession("x"))
})

test("a kept key the server no longer has reads as none, so the open history locks; a fault doesn't", async (t) => {
  answer(t, new Response(null, { status: 404 }))
  assert.equal(await readKeptKey(), null)

  t.mock.restoreAll()
  answer(t, new Response(null, { status: 500 }))
  await assert.rejects(readKeptKey(), RequestError)
})

test("a reset link sends the login key as the password, and a used link reads apart from a limit or a fault", async (t) => {
  const calls = answer(t, Response.json({ email: "ben@example.com" }))
  assert.deepEqual(await readResetEmail("reset-token"), { kind: "ok", email: "ben@example.com" })
  assert.equal(calls[0].url, "/api/password-reset/email")
  assert.deepEqual(JSON.parse(String(calls[0].init?.body)), { token: "reset-token" })

  t.mock.restoreAll()
  const sent = answer(t, new Response(null, { status: 204 }))
  assert.deepEqual(await resetPassword("reset-token", "key"), { kind: "ok" })
  assert.equal(sent[0].url, "/api/password-reset")
  assert.deepEqual(JSON.parse(String(sent[0].init?.body)), { token: "reset-token", password: "key" })

  const answers: [Response | Error, object][] = [
    [new Response(null, { status: 404 }), { kind: "gone" }],
    [
      new Response(null, { status: 429, headers: { "retry-after": "300" } }),
      { kind: "limited", retryAfterSeconds: 300 }
    ],
    [new Response(null, { status: 500 }), { kind: "failed" }],
    [new TypeError("Failed to fetch"), { kind: "failed" }]
  ]
  for (const [response, result] of answers) {
    t.mock.restoreAll()
    answer(t, response)
    assert.deepEqual(await resetPassword("reset-token", "key"), result)
    t.mock.restoreAll()
    answer(t, response instanceof Response ? response.clone() : response)
    assert.deepEqual(await readResetEmail("reset-token"), result)
  }

  t.mock.restoreAll()
  answer(t, new Response("<html>bad gateway</html>", { status: 200 }))
  assert.deepEqual(await readResetEmail("reset-token"), { kind: "failed" })
})

test("an admin creates a reset link for one account with their own login key, and a wrong password reads as one", async (t) => {
  const calls = answer(t, Response.json({ token: "reset-token" }, { status: 201 }))
  assert.deepEqual(await createPasswordReset("a/b", "key"), { kind: "ok", token: "reset-token" })
  assert.equal(calls[0].url, "/api/users/a%2Fb/password-reset")
  assert.deepEqual(JSON.parse(String(calls[0].init?.body)), { password: "key" })

  t.mock.restoreAll()
  answer(t, new Response(null, { status: 403 }))
  assert.deepEqual(await createPasswordReset("a", "key"), { kind: "wrong" })

  t.mock.restoreAll()
  answer(t, new Response("<html>bad gateway</html>", { status: 200 }))
  assert.deepEqual(await createPasswordReset("a", "key"), { kind: "failed" })

  t.mock.restoreAll()
  answer(t, new Response(null, { status: 403 }))
  await assert.rejects(listUsers())
})

test("the unlock poll tells waiting from an ended code and hands the answer on once it came", async (t) => {
  const calls = answer(t, new Response(null, { status: 204 }))
  assert.deepEqual(await readUnlockAnswer("id-1"), { kind: "waiting" })
  assert.equal(calls[0].url, "/api/unlock-request/id-1", "a tab asks for its own code only")
  t.mock.reset()
  answer(t, Response.json({ type: "about:blank", title: "Not Found" }, { status: 404 }))
  assert.deepEqual(await readUnlockAnswer("id-1"), { kind: "gone" })
  t.mock.reset()
  answer(t, Response.json({ sealed: "AAAA" }))
  assert.deepEqual(await readUnlockAnswer("id-1"), { kind: "sealed", sealed: "AAAA" })
})

test("each refused request says what the page can tell the user, and any other answer that it failed", async (t) => {
  const change = { password: "key", email: "anna@example.com", newPassword: "new", wrappedKey: null }
  const schedule = { every: "day", weekday: 0, hour: 3, kept: 7 } as const
  const requests: [() => Promise<{ kind: string }>, Record<number, string>, unanswered?: string][] = [
    [() => fetchWrappedKey("key"), { 403: "wrong", 404: "none" }],
    [() => saveSchedule(schedule, "key"), { 204: "ok", 403: "wrong" }],
    // A proxy's page with status 200 is no started restore.
    [() => startRestore("a.backup", "key"), { 202: "ok", 200: "failed", 403: "wrong", 404: "gone", 409: "running" }],
    [() => startSetupRestore("a.backup", ""), { 200: "failed" }],
    [() => emptyTrash("key"), { 204: "ok", 403: "wrong" }],
    [() => createImport("key"), { 403: "wrong" }],
    [() => requestReset("anna@example.com"), { 204: "ok", 404: "failed" }],
    [() => rename("Anna"), { 204: "ok", 400: "failed" }],
    [() => changeLogin(change), { 204: "ok", 403: "wrong", 409: "emailTaken" }, "unanswered"]
  ]
  for (const [request, kinds, unanswered = "failed"] of requests) {
    for (const [status, kind] of Object.entries({ ...kinds, 429: "limited", 500: "failed" })) {
      t.mock.restoreAll()
      answer(t, new Response(null, { status: Number(status) }))
      assert.equal((await request()).kind, kind, `${request} on ${status}`)
    }
    t.mock.restoreAll()
    answer(t, new TypeError("Failed to fetch"))
    assert.deepEqual(await request(), { kind: unanswered })
  }
})

test("a list reads as failed when the answer isn't one, so the page offers Try again instead of breaking", async (t) => {
  for (const list of [listDevices, listInvites, listLiveLinks, listSessions, listUsers]) {
    t.mock.restoreAll()
    answer(t, Response.json([]))
    assert.deepEqual(await list(), [])

    t.mock.restoreAll()
    answer(t, Response.json({ title: "Sign in to the proxy" }))
    await assert.rejects(list(), RequestError)
  }
})

/** Every request gets `response`, and `/api/me`, which tells whether the session ended, gets `me`. */
function answerWithMe(t: TestContext, response: () => Response, me: () => Response) {
  const ended: string[] = []
  t.after(() => onSessionEnd(() => {}))
  onSessionEnd(() => ended.push("ended"))
  t.mock.method(globalThis, "fetch", async (url: string, init?: RequestInit) =>
    url === "/api/me" && !init?.method ? me() : response()
  )
  return ended
}

const unauthorized = () => new Response(null, { status: 401 })

test("every request that finds the session ended says so before its page could show an error", async (t) => {
  const requests: (() => Promise<unknown>)[] = [
    listUsers,
    listDevices,
    readAccount,
    readKeptKey,
    () => readDays(0, 1),
    () => readUnlockAnswer("id-1"),
    () => rename("Anna"),
    () => createPairing("key"),
    () => fetchWrappedKey("key"),
    () => storeBasemap({ style: "", dark: "", attribution: "", elevation: false }),
    checkMail,
    () => checkUpload(1)
  ]
  for (const request of requests) {
    t.mock.restoreAll()
    const steps = answerWithMe(t, unauthorized, unauthorized)
    const settled = () => steps.push("answered")
    await request().then(settled, settled)
    assert.deepEqual(steps, ["ended", "answered"], String(request))
  }
})

test("a 401 to a request older than the current session signs nobody out, nor does a check that fails", async (t) => {
  for (const me of [() => Response.json(anna), () => new Response(null, { status: 503 }), () => Response.error()]) {
    t.mock.restoreAll()
    const ended = answerWithMe(t, unauthorized, me)
    await assert.rejects(listUsers(), RequestError)
    assert.deepEqual(ended, [])
  }
})

test("a refused or failed request doesn't end the session", async (t) => {
  for (const status of [403, 500]) {
    t.mock.restoreAll()
    const ended = answerWithMe(t, () => new Response(null, { status }), unauthorized)
    await assert.rejects(listUsers(), RequestError)
    assert.deepEqual(ended, [])
  }
})

test("a request a dialog waits for gives up after 30 seconds, since the dialog can't be closed meanwhile", async (t) => {
  const list = { path: "places", field: "places" } as const
  const change = { password: "old", email: "anna@example.com", newPassword: "new", wrappedKey: null }
  const requests: (() => Promise<unknown>)[] = [
    () => rename("Anna"),
    () => fetchWrappedKey("key"),
    readAccount,
    () => changeLogin(change),
    forgetKeptKey,
    () => storeKeptKey("key"),
    () => moveToTrash("id", "sealed"),
    () => readList(list),
    () => writeList(list, 1, "sealed"),
    () => deleteMapLayer("layer-1"),
    () => removeDevice("id", "key"),
    () => emptyTrash("key"),
    () => createPasswordReset("id", "key"),
    () => saveSchedule({ every: "day", weekday: 1, hour: 3, kept: 14 }, "key"),
    () => startRestore("backup", "key")
  ]
  const limit = new AbortController().signal
  for (const request of requests) {
    t.mock.restoreAll()
    const timeout = t.mock.method(AbortSignal, "timeout", () => limit)
    const calls = answer(t, new Response(null, { status: 503 }))
    await request().catch(() => {})
    assert.equal(calls[0].init?.signal, limit, String(request))
    assert.deepEqual(timeout.mock.calls[0].arguments, [30_000])
  }
})

test("restoring an entry that went already worked, while one whose points are being deleted for good can't be", async (t) => {
  for (const [status, restored] of [
    [204, true],
    [404, true],
    [409, false],
    [429, false]
  ] as const) {
    t.mock.restoreAll()
    answer(t, new Response(null, { status }))
    assert.equal(await restoreTrash("id"), restored, String(status))
  }
})

test("the limit also ends the check after a 401, and signs nobody out when that check gets no answer", async (t) => {
  const limit = new AbortController()
  t.mock.method(AbortSignal, "timeout", () => limit.signal)
  const hanging = (signal?: AbortSignal | null) =>
    new Promise<Response>((_, reject) => signal?.addEventListener("abort", () => reject(signal.reason)))
  const ended: string[] = []
  t.after(() => onSessionEnd(() => {}))
  onSessionEnd(() => ended.push("ended"))
  t.mock.method(globalThis, "fetch", async (_url: string, init?: RequestInit) =>
    init?.method === "PATCH" ? unauthorized() : hanging(init?.signal)
  )
  const renamed = rename("Anna")
  await setImmediate()
  limit.abort()
  assert.deepEqual(await Promise.race([renamed, setImmediate("still waiting")]), { kind: "failed" })
  assert.deepEqual(ended, [])
})

test("an upload, a backup and the setup's restore take as long as they need", async (t) => {
  const calls = answer(t, new Response(null, { status: 503 }))
  const requests = [
    () => uploadImportBatch("token", ["block"]),
    () => checkUpload(1),
    startBackup,
    () => startSetupRestore("backup", "")
  ]
  for (const request of requests) await request().catch(() => {})
  assert.deepEqual(
    calls.map(({ init }) => init?.signal),
    requests.map(() => undefined)
  )
})

test("creating an invite posts and hands its token on, which no list shows again", async (t) => {
  const invite = { id: "a", expiresAt: "2026-12-31T12:00:00.000Z", token: "invite-token" }
  const calls = answer(t, Response.json(invite, { status: 201 }))
  assert.deepEqual(await createInvite(), invite)
  assert.equal(calls[0].init?.method, "POST")
})
