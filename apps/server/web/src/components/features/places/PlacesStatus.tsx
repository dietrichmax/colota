/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { HistoryStays } from "../../../hooks/useHistoryStays.ts"
import { Button } from "../../ui/Button.tsx"
import { ErrorMessage } from "../../ui/ErrorMessage.tsx"
import { unreadableText } from "./placeText.ts"

type Props = { failed: boolean; stays: HistoryStays; onRetry: () => void }

/** What keeps the places or their visits from showing whole, as both Places pages say it. */
export function PlacesStatus({ failed, stays, onRetry }: Props) {
  if (failed) return <ErrorMessage>Your places couldn't be read. Reload the page to try again.</ErrorMessage>
  if (stays.kind === "failed") {
    return (
      <ErrorMessage>
        Visits couldn't be counted.{" "}
        <Button variant="plain" onClick={onRetry}>
          Try again
        </Button>
      </ErrorMessage>
    )
  }
  if (stays.kind === "read" && stays.unreadable > 0)
    return <ErrorMessage>{unreadableText(stays.unreadable)}</ErrorMessage>
  if (stays.kind === "read" && stays.editsFailed) {
    return <ErrorMessage>Your trip edits couldn't be read, so visits are counted without them.</ErrorMessage>
  }
  return null
}
