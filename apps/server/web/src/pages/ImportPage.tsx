/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { useEffect } from "react"
import { readAccount } from "../api/account.ts"
import { pointsText } from "../components/features/history/pointText.ts"
import { ImportMonths } from "../components/features/import/ImportMonths.tsx"
import { ImportProgress } from "../components/features/import/ImportProgress.tsx"
import { ImportSource } from "../components/features/import/ImportSource.tsx"
import { ImportStart } from "../components/features/import/ImportStart.tsx"
import { focusTitle, type SectionHead } from "../components/features/settings/SettingsHead.tsx"
import { Button } from "../components/ui/Button.tsx"
import { Card } from "../components/ui/Card.tsx"
import { ErrorMessage } from "../components/ui/ErrorMessage.tsx"
import { Steps } from "../components/ui/Steps.tsx"
import { type Stage, useImport } from "../hooks/useImport.ts"
import { useLoad } from "../hooks/useLoad.ts"
import { monthRows, totalOf } from "../import/progress.ts"
import { sizeText } from "../utils/sizeText.ts"
import { secondsLeft, timeLeftText } from "../utils/timeLeft.ts"
import "./ImportPage.css"

const STEPS = ["Choose file", "Test run", "Import", "Done"]

const STEP_OF: Record<Stage["kind"], number> = { choose: 0, testing: 1, tested: 2, running: 2, paused: 2, done: 3 }

type Props = {
  head: SectionHead
  /** Null while no password can open the history. */
  recoveryKey: Uint8Array | null
  /** While it runs or is paused, since signing in again would lose where it stopped. */
  onRunning: (running: boolean) => void
  onBack: () => void
  onAddPhone: () => void
  onOpenHistory: () => void
}

/** Another app's export, read and sealed in this browser and uploaded under an import of its own. */
export function ImportPage({ head, recoveryKey, onRunning, onBack, onAddPhone, onOpenHistory }: Props) {
  const { file, choose, stage, tested, progress, test, cancelTest, start, pause, resume, another } = useImport()
  const account = useLoad(readAccount)
  const running = stage.kind === "running" || stage.kind === "paused"

  useEffect(() => {
    if (!running) return
    onRunning(true)
    return () => onRunning(false)
  }, [running, onRunning])

  // The button that led here is gone, with the page or the step it was in.
  useEffect(() => {
    if (document.activeElement === document.body) focusTitle()
  }, [stage.kind])

  const all = tested ? [...tested.survey.months.values()].reduce((sum, count) => sum + count, 0) : 0
  const total = totalOf(progress.tallies)
  const done = total.held + total.imported

  function runningText() {
    if (stage.kind !== "running") return null
    if (stage.waitSeconds !== null)
      return `Colota Server limits how fast an import goes. Going on in ${stage.waitSeconds} s.`
    const left = secondsLeft(progress.start, done, all, Date.now())
    return left === null ? null : timeLeftText(left)
  }

  return (
    <>
      {head({ title: "Import from another app", back: { label: "Export & import", onClick: onBack } })}
      <Steps label="Steps" steps={STEPS} current={STEP_OF[stage.kind]} />
      <div className="import-stage">
        {stage.kind === "choose" && <ImportSource file={file} problem={stage.problem} onFile={choose} onTest={test} />}
        {stage.kind === "testing" && file && (
          <ImportProgress
            title={(percent) => `Checking points, ${percent}`}
            share={stage.total ? stage.done / stage.total : 0}
          >
            <p className="card-text">
              {file.name}, {sizeText(file.size)}. Your browser checks times and locations. Nothing has been sent to the
              server.
            </p>
            <div className="actions">
              <Button variant="secondary" onClick={cancelTest}>
                Cancel test run
              </Button>
            </div>
          </ImportProgress>
        )}
        {stage.kind === "tested" && account.failed && (
          <ErrorMessage onRetry={account.reload}>Loading your account didn't work.</ErrorMessage>
        )}
        {stage.kind === "tested" && tested && (
          <ImportStart
            survey={tested.survey}
            points={all}
            account={account.data}
            recoveryKey={recoveryKey}
            onAddPhone={onAddPhone}
            onAnother={another}
            onStart={start}
          />
        )}
        {(stage.kind === "running" || stage.kind === "paused") && (
          <ImportProgress
            title={(percent) => (stage.kind === "paused" ? `Paused at ${percent}` : `Importing, ${percent}`)}
            share={done / all}
          >
            {stage.kind === "paused" && stage.problem && <ErrorMessage>{stage.problem}</ErrorMessage>}
            <p className="card-text">
              {done.toLocaleString()} of {pointsText(all)}. <span role="status">{runningText()}</span>{" "}
              {stage.kind === "paused"
                ? "If you close this page, choose the same ZIP again to go on."
                : "Keep this page open. Your browser encrypts each batch before sending it."}
            </p>
            <div className="actions">
              {stage.kind === "paused" ? (
                <Button onClick={resume}>Continue</Button>
              ) : (
                <Button variant="secondary" aria-disabled={stage.pausing} onClick={pause}>
                  {stage.pausing ? "Pausing…" : "Pause"}
                </Button>
              )}
            </div>
          </ImportProgress>
        )}
        {stage.kind === "done" && (
          <Card>
            <div role="status">
              <h2 className="settings-lead">{pointsText(total.imported)} imported</h2>
              {total.held > 0 && (
                <p className="card-text">
                  {total.held.toLocaleString()} {total.held === 1 ? "was" : "were"} already on the server.
                </p>
              )}
            </div>
            <div className="actions">
              <Button onClick={onOpenHistory}>Open history</Button>
              <Button variant="plain" onClick={another}>
                Import another file
              </Button>
            </div>
          </Card>
        )}
        {tested && (stage.kind === "running" || stage.kind === "paused" || stage.kind === "done") && (
          <ImportMonths rows={monthRows(tested.survey.months, progress.tallies)} />
        )}
      </div>
    </>
  )
}
