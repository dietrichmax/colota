/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { timeLeftText } from "../../../import/progress.ts"
import { Bar } from "../../ui/Bar.tsx"
import { Card } from "../../ui/Card.tsx"
import { ErrorMessage } from "../../ui/ErrorMessage.tsx"
import "./ImportProgress.css"

type Props = {
  paused: boolean
  done: number
  all: number
  /** Seconds until a rate limit lets the import go on. */
  waitSeconds: number | null
  secondsLeft: number | null
  problem: string | null
}

/** How far a running or paused import got. */
export function ImportProgress({ paused, done, all, waitSeconds, secondsLeft, problem }: Props) {
  return (
    <Card aria-label="Progress">
      <div className="import-progress-head">
        <h2>{paused ? "Paused" : "Importing points"}</h2>
        <span className="import-count">
          {done.toLocaleString()} of {all.toLocaleString()} · {Math.floor((done / all) * 100)}%
        </span>
      </div>
      <Bar share={done / all} />
      {problem && <ErrorMessage>{problem}</ErrorMessage>}
      <p className="card-text import-progress-text" role="status">
        {waitSeconds !== null
          ? `Colota Server limits how fast an import goes. Going on in ${waitSeconds} s. `
          : secondsLeft !== null
            ? `${timeLeftText(secondsLeft)} `
            : ""}
        This browser reads the file and encrypts each batch before it is sent, so keep the page open. If it closes,
        choose the same file again and the import goes on where it stopped.
      </p>
    </Card>
  )
}
