/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { ReactNode } from "react"
import { Button } from "./Button.tsx"
import "./ErrorMessage.css"

type Props = { children: ReactNode; onRetry?: () => void }

export function ErrorMessage({ children, onRetry }: Props) {
  return (
    <p className="error-message" role="alert">
      {children}
      {onRetry && (
        <>
          {" "}
          <Button variant="plain" onClick={onRetry}>
            Try again
          </Button>
        </>
      )}
    </p>
  )
}
