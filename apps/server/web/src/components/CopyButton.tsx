/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { useState } from "react"
import { Button } from "./Button.tsx"
import { ErrorMessage } from "./ErrorMessage.tsx"

type Props = { text: string; variant?: "outlined"; label?: string }

export function CopyButton({ text, variant, label = "Copy link" }: Props) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle")
  return (
    <>
      <div className="actions">
        <Button
          variant={variant}
          onClick={() =>
            navigator.clipboard.writeText(text).then(
              () => setState("copied"),
              () => setState("failed")
            )
          }
        >
          {state === "copied" ? "Copied" : label}
        </Button>
        <span className="visually-hidden" role="status">
          {state === "copied" ? "Copied" : ""}
        </span>
      </div>
      {state === "failed" && <ErrorMessage>Copying didn't work. Select the text and copy it yourself.</ErrorMessage>}
    </>
  )
}
