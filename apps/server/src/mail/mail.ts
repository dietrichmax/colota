/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { createTransport } from "nodemailer"
import type { MailSettings } from "./mailSettings.ts"

export type Mail = { to: string; subject: string; text: string }
export type Mailer = { send: (mail: Mail) => Promise<unknown>; verify: () => Promise<unknown> }

type MailError = { code?: string; responseCode?: number }

export function smtpMailer({ host, port, security, auth, from }: MailSettings): Mailer {
  const transport = createTransport({
    host,
    port,
    secure: security === "tls",
    requireTLS: security === "starttls",
    ignoreTLS: security === "off",
    auth,
    // The setup check waits for verify(), so a mail server that never answers must not hold it for minutes.
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 20_000
  })
  return { send: (mail) => transport.sendMail({ from, ...mail }), verify: () => transport.verify() }
}

const utcTime = (at: Date) => at.toLocaleString("en-GB", { timeZone: "UTC", dateStyle: "medium", timeStyle: "short" })
const phonesPage = (url: string | undefined) => (url ? `${url}, Settings › Phones` : "Settings › Phones")

// A quotation mark in a phone's name must not end the quote and pass for the mail's text.
const quoted = (name: string) => `"${name.replaceAll('"', "'")}"`

/** The owner's warning that a phone joined the account, which only someone with the password can make happen. */
export function newPhoneMail(to: string, phone: string, at: Date, url: string | undefined): Mail {
  return {
    to,
    subject: "New phone on your Colota Server",
    // Whoever pairs the phone names it. The `name` schema refuses line breaks, so the name stays on its labelled line.
    text:
      `A phone was paired with your account on ${utcTime(at)} UTC.\n\nIts name: ${phone}\n\n` +
      `If this wasn't you, remove it in ${phonesPage(url)}. Pairing needs your password, so also ask an admin for a password reset.\n`
  }
}

/** The owner asked to hear when a phone stops sending, so a dead or stopped phone doesn't leave a gap unnoticed. */
export function silentPhoneMail(to: string, phone: string, lastContact: Date, url: string | undefined): Mail {
  return {
    to,
    subject: "A phone stopped sending to your Colota Server",
    text:
      `${quoted(phone)} last reached your Colota Server on ${utcTime(lastContact)} UTC and has sent nothing since.\n\n` +
      "If it should be recording, open Colota on it and check that tracking is on and that it is online. " +
      `To stop these emails, turn them off in ${phonesPage(url)}.\n`
  }
}

/** The link a user asked for at Forgot password?, to the address the account signs in with. */
export function resetMail(to: string, url: string, token: string): Mail {
  return {
    to,
    subject: "Reset your Colota Server password",
    text:
      `Someone asked to reset the password for this address on ${url}. Open this link within an hour to set a new one:\n\n` +
      `${url}/#reset=${token}\n\n` +
      "The link works once. If you didn't ask, ignore this email and your password stays as it is.\n\n" +
      "After the reset your history stays locked until Colota on your phone takes the new password.\n"
  }
}

/** Goes to the old address, so someone who changed it with a stolen password doesn't do it unseen. */
export function emailChangedMail(to: string, newEmail: string, at: Date, url: string | undefined): Mail {
  return {
    to,
    subject: "Your Colota Server email changed",
    text:
      `Your account on ${url ?? "your Colota Server"} signs in with ${newEmail} instead of this address since ${utcTime(at)} UTC.\n\n` +
      "If this wasn't you, someone knows your password. Ask an admin of the server to reset it.\n"
  }
}

/** Sends without holding up the request. The log names only the kind of failure: an SMTP answer can carry the address. */
export function sendLater(mailer: Mailer | undefined, mail: Mail) {
  if (!mailer) return
  mailer
    .send(mail)
    .catch((error: MailError) =>
      console.error(`Mail not sent: ${error.code ?? "error"}${error.responseCode ? ` ${error.responseCode}` : ""}`)
    )
}

/** Whether the mail server takes the connection and the login, without sending; a failure gives only its code. */
export async function checkMail(
  mailer: Mailer | undefined
): Promise<{ mail: "off" | "ok" | "failed"; mailError?: string }> {
  if (!mailer) return { mail: "off" }
  try {
    await mailer.verify()
    return { mail: "ok" }
  } catch (error) {
    return { mail: "failed", mailError: (error as MailError).code ?? "error" }
  }
}
