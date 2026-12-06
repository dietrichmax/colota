/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

const PORTS = { starttls: 587, tls: 465, off: 25 }

export type Security = keyof typeof PORTS

export type MailSettings = {
  host: string
  port: number
  security: Security
  auth: { user: string; pass: string } | undefined
  from: string
}

export type SmtpVariables = {
  COLOTA_SMTP_HOST?: string
  COLOTA_SMTP_PORT?: string
  /** `starttls` (the default), `tls` or `off`. */
  COLOTA_SMTP_SECURITY?: string
  COLOTA_SMTP_USERNAME?: string
  COLOTA_SMTP_PASSWORD?: string
  COLOTA_SMTP_FROM?: string
}

/** Undefined without a host, so no mail goes out; a half-filled setting stops the start instead of staying silent. */
export function readMailSettings(variables: SmtpVariables): MailSettings | undefined {
  const { COLOTA_SMTP_HOST: host, COLOTA_SMTP_PORT: port, COLOTA_SMTP_SECURITY: security = "starttls" } = variables
  const { COLOTA_SMTP_USERNAME: user, COLOTA_SMTP_PASSWORD: pass, COLOTA_SMTP_FROM: from } = variables
  if (!host) {
    if (port || variables.COLOTA_SMTP_SECURITY || user || pass || from) {
      throw new Error("The COLOTA_SMTP_ settings need COLOTA_SMTP_HOST")
    }
    return undefined
  }
  if (!(security in PORTS)) throw new Error("COLOTA_SMTP_SECURITY needs starttls, tls or off")
  if ((port && !/^[1-9][0-9]{0,4}$/.test(port)) || Number(port) > 65535) {
    throw new Error("COLOTA_SMTP_PORT needs a port number")
  }
  if (!user !== !pass) throw new Error("COLOTA_SMTP_USERNAME and COLOTA_SMTP_PASSWORD go together")
  if (!from?.includes("@")) throw new Error("COLOTA_SMTP_FROM needs the address mails come from")
  const kind = security as Security
  return {
    host,
    port: port ? Number(port) : PORTS[kind],
    security: kind,
    auth: user && pass ? { user, pass } : undefined,
    from
  }
}
