/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { CopyButton } from "../../ui/CopyButton.tsx"
import { QrCode } from "../../ui/QrCode.tsx"

export function PairingCode({ link, until }: { link: string; until: number }) {
  return (
    <>
      <QrCode text={link} label="Pairing code for Colota" />
      <p className="card-text">
        Scan the code with the phone's camera, or open the link on the phone. It works once, until{" "}
        {new Date(until).toLocaleTimeString(undefined, { timeStyle: "short" })}.
      </p>
      <code className="link-text">
        <a href={link}>{link}</a>
      </code>
      <CopyButton text={link} variant="plain" />
    </>
  )
}
