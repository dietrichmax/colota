/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { useMediaQuery } from "../../../hooks/useMediaQuery.ts"
import { CopyButton } from "../../ui/CopyButton.tsx"
import { QrCode } from "../../ui/QrCode.tsx"

export function PairingCode({ link, until }: { link: string; until: number }) {
  // A phone can't scan its own screen.
  const touch = useMediaQuery("(pointer: coarse)")
  const once = `It works once, until ${new Date(until).toLocaleTimeString(undefined, { timeStyle: "short" })}.`

  return (
    <>
      {touch && (
        <>
          <h2>Is Colota on this phone?</h2>
          <p className="card-text">Open the pairing link here. {once}</p>
          <a className="button primary" href={link}>
            Open in Colota
          </a>
          <p className="card-text">Nothing happens? Install or update Colota.</p>
          <h2>Or pair another phone</h2>
        </>
      )}
      <QrCode text={link} label="Pairing code for Colota" />
      <p className="card-text">
        {touch
          ? "Scan the code with its camera, or copy the link and open it there."
          : `Scan the code with the phone's camera to open Colota, or open the link on the phone. ${once}`}
      </p>
      {!touch && (
        <code className="link-text">
          <a href={link}>{link}</a>
        </code>
      )}
      <CopyButton text={link} variant="plain" showOnFail={touch} />
    </>
  )
}
