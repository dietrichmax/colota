/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { createTransport } from "nodemailer"
import type { MailSettings } from "./mailSettings.ts"

export type Mail = { to: string; subject: string; text: string }
export type SendMail = (mail: Mail) => Promise<unknown>

export function smtpSender({ host, port, security, auth, from }: MailSettings): SendMail {
  const transport = createTransport({
    host,
    port,
    secure: security === "tls",
    requireTLS: security === "starttls",
    ignoreTLS: security === "off",
    auth
  })
  return (mail) => transport.sendMail({ from, ...mail })
}

/** The owner's warning that a phone joined the account, which only someone with the password can make happen. */
export function newPhoneMail(to: string, phone: string, at: Date, url: string | undefined): Mail {
  const time = at.toLocaleString("en-GB", { timeZone: "UTC", dateStyle: "medium", timeStyle: "short" })
  const where = url ? `${url}, Settings › Devices & access` : "Settings › Devices & access"
  return {
    to,
    subject: "New phone on your Colota Server",
    text:
      `"${phone}" was paired with your account on ${time} UTC.\n\n` +
      `If this wasn't you, remove it in ${where}. Pairing needs your password, so also ask an admin for a password reset.\n`
  }
}

/** Sends without holding up the request. The log names only the kind of failure: an SMTP answer can carry the address. */
export function sendLater(send: SendMail | undefined, mail: Mail) {
  if (!send) return
  send(mail).catch((error: { code?: string; responseCode?: number }) =>
    console.error(`Mail not sent: ${error.code ?? "error"}${error.responseCode ? ` ${error.responseCode}` : ""}`)
  )
}
