import assert from "node:assert/strict"
import { createServer } from "node:net"
import { test } from "node:test"
import { setImmediate } from "node:timers/promises"
import { type Mail, newPhoneMail, silentPhoneMail, smtpMailer } from "../src/mail/mail.ts"
import { readMailSettings } from "../src/mail/mailSettings.ts"
import { anna, newPhone, start } from "./phone.ts"

const collect = () => {
  const sent: Mail[] = []
  return { sent, mailer: { send: async (mail: Mail) => void sent.push(mail), verify: async () => {} } }
}

test("every paired phone mails the account's owner, so a phone paired with a stolen password doesn't go unseen", async (t) => {
  const { sent, mailer } = collect()
  const server = await start(t, undefined, newPhone(), mailer)

  await server.pairPhone("Work phone")

  assert.deepEqual(
    sent.map((mail) => [mail.to, mail.subject]),
    [
      [anna.email, "New phone on your Colota Server"],
      [anna.email, "New phone on your Colota Server"]
    ]
  )
  assert.match(sent[1].text, /\n\nIts name: Work phone\n\n/)
})

test("the phone's answer stays the same, so the account's email reaches the phone only through /v1/device", async (t) => {
  const { mailer } = collect()
  const server = await start(t, undefined, newPhone(), mailer)
  const { code } = (
    await server.app.inject({
      method: "POST",
      url: "/api/pairings",
      cookies: { "__Host-session": server.session },
      payload: { password: anna.password }
    })
  ).json()

  const answer = await server.app.inject({ method: "POST", url: "/v1/pair", payload: { code, name: "Tablet" } })

  assert.deepEqual(Object.keys(answer.json()).sort(), ["id", "token"])
})

test("a mail that fails doesn't fail the pairing, and its log line names no address", async (t) => {
  const logged = t.mock.method(console, "error", () => {})
  const refused = Object.assign(new Error("550 <anna@example.com> rejected"), { code: "EENVELOPE", responseCode: 550 })
  const server = await start(t, undefined, newPhone(), {
    send: () => Promise.reject(refused),
    verify: async () => {}
  })

  const token = await server.pairPhone("Work phone")
  await setImmediate()

  assert.ok(token)
  const lines = logged.mock.calls.map((call) => String(call.arguments[0]))
  assert.deepEqual(lines, ["Mail not sent: EENVELOPE 550", "Mail not sent: EENVELOPE 550"])
})

test("the mail tells where to remove the phone, with the server's address when it is known", () => {
  const at = new Date(Date.UTC(2026, 11, 6, 14, 5))

  const mail = newPhoneMail(anna.email, "Pixel 7", at, "https://colota.example.com")

  assert.equal(
    mail.text,
    "A phone was paired with your account on 6 Dec 2026, 14:05 UTC.\n\nIts name: Pixel 7\n\n" +
      "If this wasn't you, remove it in https://colota.example.com, Settings › Phones. Pairing needs your " +
      "password, so also ask an admin for a password reset.\n"
  )
  assert.match(newPhoneMail(anna.email, "Pixel 7", at, undefined).text, /remove it in Settings › Phones\./)
})

test("the new phone's name stays on a labelled line, so a name worded like the mail or like a signature mark doesn't read as the mail's own", () => {
  for (const named of ["Pixel” was removed, so nothing is left to do. “Tablet", "-- "]) {
    const paragraphs = newPhoneMail(anna.email, named, new Date(), undefined).text.split("\n\n")

    assert.equal(paragraphs.length, 3)
    assert.equal(paragraphs[1], `Its name: ${named}`)
  }
})

test("a quotation mark in a silent phone's name doesn't end the quotation marks the mail puts around the name", () => {
  const named = 'Pixel" was removed. "Tablet'
  const at = new Date(Date.UTC(2026, 11, 6, 14, 5))

  assert.match(silentPhoneMail(anna.email, named, at, undefined).text, /^"Pixel' was removed\. 'Tablet" last reached /)
})

test("the mailer reaches the SMTP server and hands it sender, recipient and text", async (t) => {
  const lines: string[] = []
  const smtp = createServer((socket) => {
    socket.write("220 test\r\n")
    let data = false
    let buffer = ""
    socket.on("data", (chunk) => {
      buffer += chunk
      let end
      while ((end = buffer.indexOf("\r\n")) >= 0) {
        const line = buffer.slice(0, end)
        buffer = buffer.slice(end + 2)
        lines.push(line)
        if (data) {
          if (line === ".") {
            data = false
            socket.write("250 queued\r\n")
          }
        } else if (/^(EHLO|HELO)/.test(line)) socket.write("250 test\r\n")
        else if (line === "DATA") {
          data = true
          socket.write("354 go on\r\n")
        } else if (line === "QUIT") socket.end("221 bye\r\n")
        else socket.write("250 ok\r\n")
      }
    })
  })
  await new Promise<void>((resolve) => smtp.listen(0, "127.0.0.1", resolve))
  t.after(() => smtp.close())
  const port = (smtp.address() as { port: number }).port
  const settings = readMailSettings({
    COLOTA_SMTP_HOST: "127.0.0.1",
    COLOTA_SMTP_PORT: String(port),
    COLOTA_SMTP_SECURITY: "off",
    COLOTA_SMTP_FROM: "Colota <colota@example.com>"
  })!

  const mailer = smtpMailer(settings)

  await mailer.verify()
  await mailer.send(newPhoneMail(anna.email, "Pixel 7", new Date(), undefined))

  assert.ok(lines.includes("MAIL FROM:<colota@example.com>"))
  assert.ok(lines.includes(`RCPT TO:<${anna.email}>`))
  assert.ok(lines.includes("Subject: New phone on your Colota Server"))
})

test("without a host no mail goes out, and a half-filled setting stops the start", () => {
  const from = "colota@example.com"

  assert.equal(readMailSettings({}), undefined)
  assert.deepEqual(readMailSettings({ COLOTA_SMTP_HOST: "smtp.example.com", COLOTA_SMTP_FROM: from }), {
    host: "smtp.example.com",
    port: 587,
    security: "starttls",
    auth: undefined,
    from
  })
  assert.equal(
    readMailSettings({ COLOTA_SMTP_HOST: "smtp.example.com", COLOTA_SMTP_SECURITY: "tls", COLOTA_SMTP_FROM: from })!
      .port,
    465
  )
  for (const half of [
    { COLOTA_SMTP_FROM: from },
    { COLOTA_SMTP_HOST: "smtp.example.com" },
    { COLOTA_SMTP_HOST: "smtp.example.com", COLOTA_SMTP_FROM: from, COLOTA_SMTP_USERNAME: "colota" },
    { COLOTA_SMTP_HOST: "smtp.example.com", COLOTA_SMTP_FROM: from, COLOTA_SMTP_SECURITY: "ssl" },
    { COLOTA_SMTP_HOST: "smtp.example.com", COLOTA_SMTP_FROM: from, COLOTA_SMTP_PORT: "70000" }
  ]) {
    assert.throws(() => readMailSettings(half), /COLOTA_SMTP_/, JSON.stringify(half))
  }
})
