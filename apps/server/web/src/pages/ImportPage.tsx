/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { type ReactNode, useEffect, useRef } from "react"
import { readAccount } from "../api.ts"
import { Bar } from "../components/ui/Bar.tsx"
import { Button } from "../components/ui/Button.tsx"
import { Card } from "../components/ui/Card.tsx"
import { ErrorMessage } from "../components/ui/ErrorMessage.tsx"
import { ImportMonths } from "../components/features/import/ImportMonths.tsx"
import { ImportProgress } from "../components/features/import/ImportProgress.tsx"
import { ImportSource } from "../components/features/import/ImportSource.tsx"
import { ImportStart } from "../components/features/import/ImportStart.tsx"
import { ImportSummary } from "../components/features/import/ImportSummary.tsx"
import { PageHeading } from "../components/ui/PageHeading.tsx"
import { Steps } from "../components/ui/Steps.tsx"
import { monthRows, totalOf } from "../import/progress.ts"
import { type Stage, useImport } from "../hooks/useImport.ts"
import { useLoad } from "../hooks/useLoad.ts"
import { secondsLeft } from "../utils/timeLeft.ts"
import "./ImportPage.css"

const STEPS = ["Choose file", "Test run", "Import", "Done"]

const STEP_OF: Record<Stage["kind"], number> = { choose: 0, testing: 1, tested: 2, running: 2, paused: 2, done: 3 }

type Props = {
  email: string
  accountMenu: ReactNode
  onAddPhone: () => void
  onOpenHistory: () => void
  onSignedOut: () => void
}

/** Another app's export, read and sealed in this browser and uploaded under an import of its own. */
export function ImportPage({ email, accountMenu, onAddPhone, onOpenHistory, onSignedOut }: Props) {
  const { file, setFile, stage, tested, progress, test, cancelTest, start, pause, resume, another } = useImport(
    email,
    onSignedOut
  )
  const account = useLoad(readAccount, onSignedOut)
  const heading = useRef<HTMLHeadingElement>(null)

  useEffect(() => heading.current?.focus(), [])

  const all = tested ? [...tested.survey.months.values()].reduce((sum, count) => sum + count, 0) : 0
  const total = totalOf(progress.tallies)
  const done = total.held + total.imported

  return (
    <>
      <div className="import-title">
        <PageHeading
          ref={heading}
          title="Import from another app"
          subtitle={file ? `${file.name} from Dawarich · read in this browser` : "Read in this browser"}
        />
        <div className="actions">
          {stage.kind === "running" && (
            <Button variant="secondary" disabled={stage.pausing} onClick={pause}>
              {stage.pausing ? "Pausing…" : "Pause"}
            </Button>
          )}
          {stage.kind === "paused" && <Button onClick={resume}>Continue</Button>}
          {accountMenu}
        </div>
      </div>
      <Steps label="Steps" steps={STEPS} current={STEP_OF[stage.kind]} />
      {stage.kind === "choose" && (
        <div className="import-narrow">
          <Card>
            <ImportSource file={file} onFile={setFile} />
            {stage.problem && <ErrorMessage>{stage.problem}</ErrorMessage>}
            <div className="actions">
              <Button disabled={!file} onClick={() => file && test(file)}>
                Start test run
              </Button>
            </div>
          </Card>
        </div>
      )}
      {stage.kind === "testing" && (
        <div className="import-narrow">
          <Card>
            <h2>Test run</h2>
            <Bar share={stage.total ? stage.done / stage.total : 0} />
            <p className="card-text" role="status">
              Reading the file. Nothing is sent to Colota Server yet.
            </p>
            <div className="actions">
              <Button variant="plain" onClick={cancelTest}>
                Cancel
              </Button>
            </div>
          </Card>
        </div>
      )}
      {tested && stage.kind !== "choose" && stage.kind !== "testing" && (
        <div className="import-layout">
          <div className="import-main">
            {stage.kind === "tested" && (
              <ImportStart email={email} points={all} account={account.data} onAddPhone={onAddPhone} onStart={start} />
            )}
            {(stage.kind === "running" || stage.kind === "paused") && (
              <ImportProgress
                paused={stage.kind === "paused"}
                done={done}
                all={all}
                waitSeconds={stage.kind === "running" ? stage.waitSeconds : null}
                secondsLeft={
                  stage.kind === "running" && stage.waitSeconds === null
                    ? secondsLeft(progress.start, done, all, Date.now())
                    : null
                }
                problem={stage.kind === "paused" ? stage.problem : null}
              />
            )}
            {stage.kind === "done" && (
              <Card>
                <h2>Import done</h2>
                <p className="card-text" role="status">
                  {total.imported.toLocaleString()} points imported.{" "}
                  {total.held > 0 && `${total.held.toLocaleString()} were on Colota Server already.`}
                </p>
                <div className="actions">
                  <Button onClick={onOpenHistory}>Open history</Button>
                  <Button variant="secondary" onClick={another}>
                    Import another file
                  </Button>
                </div>
              </Card>
            )}
            <ImportMonths
              rows={monthRows(tested.survey.months, progress.tallies, stage.kind === "done")}
              started={stage.kind !== "tested"}
            />
          </div>
          <ImportSummary survey={tested.survey} points={all} />
        </div>
      )}
    </>
  )
}
