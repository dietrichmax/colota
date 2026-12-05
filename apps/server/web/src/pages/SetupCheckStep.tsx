/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { useCallback, useEffect, useRef, useState } from "react"
import { checkUpload, readChecks } from "../api.ts"
import { Button } from "../components/Button.tsx"
import { CheckResults } from "../components/CheckResults.tsx"
import { ErrorMessage } from "../components/ErrorMessage.tsx"
import { RefreshIcon } from "../components/icons.tsx"
import { PageHeading } from "../components/PageHeading.tsx"
import { Steps } from "../components/Steps.tsx"
import { onlyThisComputer } from "../pairingLink.ts"
import { type CheckResult, checkNote, PHONE_BODY_BYTES, setupChecks } from "../setupChecks.ts"
import "./SetupCheckStep.css"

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
      const [{ server, sentAt, receivedAt }, upload] = await Promise.all([readChecks(), checkUpload(PHONE_BODY_BYTES)])
      setChecks(
        setupChecks({
          origin: location.origin,
          local: onlyThisComputer(location.hostname),
          server,
          clockOffsetMs: Math.max(...server.times.map((time) => Math.abs(time - (sentAt + receivedAt) / 2))),
          upload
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

  const passed = checks?.filter((check) => check.ok === true).length ?? 0
  const allPassed = checks !== null && passed === checks.length
  const summary = !checks
    ? "Checking how phones and browsers reach this server."
    : allPassed
      ? `All ${checks.length} checks passed.`
      : `${passed} of ${checks.length} checks passed.`
  const note = checks && !running && !failed ? checkNote(checks) : undefined

  return (
    <div className="content">
      <Steps label="Setup steps" steps={steps} current={steps.indexOf("Check")} />
      <PageHeading ref={heading} title="Checking your setup" subtitle={summary} />
      {checks && <CheckResults label="Checks" checks={checks} />}
      {failed && <ErrorMessage>The checks didn't run. Check again.</ErrorMessage>}
      <div className="actions">
        {allPassed ? (
          <Button onClick={onDone}>Continue</Button>
        ) : (
          <>
            <Button onClick={run} disabled={running}>
              <RefreshIcon />
              {running ? "Checking…" : "Check again"}
            </Button>
            <Button
              variant="outlined"
              onClick={onDone}
              disabled={running}
              aria-describedby={note ? "setup-note" : undefined}
            >
              Continue anyway
            </Button>
            {note && (
              <p id="setup-note" className="setup-note">
                {note}
              </p>
            )}
          </>
        )}
      </div>
    </div>
  )
}
