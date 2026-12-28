/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { CopyButton } from "./CopyButton.tsx"
import "./CopyBox.css"

/** A line to paste into a file or a terminal, with Copy beside it. */
export function CopyBox({ text }: { text: string }) {
  return (
    <div className="copy-box">
      <code>{text}</code>
      <CopyButton text={text} label="Copy" variant="plain" />
    </div>
  )
}
