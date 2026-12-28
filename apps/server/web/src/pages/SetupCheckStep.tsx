/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { useCallback, useEffect, useRef, useState } from "react"
import { checkMail, checkUpload, readChecks } from "../api/setup.ts"
import { Button } from "../components/ui/Button.tsx"
import { CheckResults } from "../components/features/setup/CheckResults.tsx"
import { ErrorMessage } from "../components/ui/ErrorMessage.tsx"
import { PageHeading } from "../components/ui/PageHeading.tsx"
import { Steps } from "../components/ui/Steps.tsx"
import { onlyThisComputer } from "../utils/pairingLink.ts"
import {
  type CheckResult,
  checkNote,
  checksTitle,
  countChecks,
  PHONE_BODY_BYTES,
  setupChecks
} from "../utils/setupChecks.ts"

type Props = { steps: string[]; onDone: () => void }

export function SetupCheckStep({ steps, onDone }: Props) {
  const heading = useRef<HTMLHeadingElement>(null)
  const started = useRef(false)
  const [checks, setChecks] = useState<CheckResult[] | null>(null)
  const [running, setRunning] = useState(false)
  const [failed, setFailed] = useState(false)

  const run = useCallback(async () => {
    setRunning(true)
    setFailed(false)
    try {
      const [{ server, sentAt, receivedAt }, upload, mail] = await Promise.all([
        readChecks(),
        checkUpload(PHONE_BODY_BYTES),
        checkMail()
      ])
      setChecks(
        setupChecks({
          origin: location.origin,
          local: onlyThisComputer(location.hostname),
          server,
          clockOffsetMs: Math.max(...server.times.map((time) => Math.abs(time - (sentAt + receivedAt) / 2))),
          upload,
          mail
        })
      )
    } catch {
      setFailed(true)
    }
    setRunning(false)
  }, [])

  useEffect(() => {
    heading.current?.focus()
    if (started.current) return
    started.current = true
    run()
  }, [run])

  const { passed, total } = countChecks(checks ?? [])
  const allPassed = checks !== null && passed === total
  const neverRan = failed && !checks
  const summary = neverRan
    ? undefined
    : !checks || running
      ? "Checking how phones and browsers reach this server."
      : allPassed
        ? `All ${total} checks passed.`
        : `${passed} of ${total} checks passed.`
  const note = checks && !running && !failed ? checkNote(checks) : undefined

  return (
    <div className="content">
      <Steps label="Setup steps" steps={steps} current={steps.indexOf("Check")} />
      <PageHeading
        ref={heading}
        title={checks && !running ? checksTitle(checks) : neverRan ? "Check your setup" : "Checking your setup"}
        subtitle={summary}
      />
      {checks && <CheckResults label="Checks" checks={checks} />}
      {failed && <ErrorMessage>The checks didn't run. Check again.</ErrorMessage>}
      <div className="actions">
        {allPassed ? (
          <Button onClick={onDone}>Continue</Button>
        ) : (
          <>
            <Button onClick={run} disabled={running}>
              {running ? "Checking…" : "Check again"}
            </Button>
            <Button
              variant="plain"
              onClick={onDone}
              disabled={running}
              aria-describedby={note ? "setup-note" : undefined}
            >
              Continue anyway
            </Button>
            {note && (
              <p id="setup-note" className="side-note">
                {note}
              </p>
            )}
          </>
        )}
      </div>
    </div>
  )
}
