/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { useEffect, useRef, useState } from "react"
import { createImport, readDays, uploadImportBatch } from "../api/history.ts"
import { unlockMessage, unlockWith } from "../history/unlock.ts"
import { passwordKeys } from "../password/index.ts"
import { passwordMessage } from "../utils/passwordMessage.ts"
import { wait } from "../utils/wait.ts"
import { NotDawarich, openExport } from "../import/dawarich.ts"
import { afterPause, type Tallies, totalOf } from "../import/progress.ts"
import { ImportStopped, type ImportTarget, runImport, survey, type Survey, type Tally } from "../import/run.ts"
import type { ZipEntry } from "../import/zip.ts"

export type Stage =
  | { kind: "choose"; problem: string | null }
  | { kind: "testing"; done: number; total: number }
  | { kind: "tested" }
  | { kind: "running"; waitSeconds: number | null; pausing: boolean }
  | { kind: "paused"; problem: string | null }
  | { kind: "done" }

type Tested = { entries: ZipEntry[]; survey: Survey; now: number }

/** The files' tallies, and where the pace for the time left is counted from. */
type Progress = { tallies: Tallies; start: { at: number; done: number } }

const NO_PROGRESS: Progress = { tallies: new Map(), start: { at: 0, done: 0 } }

const STARTING = "Starting the import"

const doneOf = (tallies: Tallies) => {
  const { held, imported } = totalOf(tallies)
  return held + imported
}

function fileProblem(error: unknown): string {
  return error instanceof NotDawarich
    ? "This isn't a Dawarich account export. Choose the ZIP from Dawarich's Exports page without unpacking it."
    : "The file couldn't be read. Download the export again and choose it here."
}

function importProblem(error: unknown): string {
  if (!(error instanceof ImportStopped)) return "The import stopped. Check the connection, then continue."
  switch (error.result) {
    case "over_quota":
      return "Your storage on Colota Server is full."
    case "unreadable":
      return "Some of your history on Colota Server doesn't open, so the import can't tell which points it holds already."
    default:
      return `Colota Server refused part of the export (${error.result}).`
  }
}

/**
 * The import's steps: a test run of the file, then the password, then the run, which Pause stops after the batch on its
 * way and Continue starts again at the file it stopped in. Leaving the page ends it and zeroes the seed.
 */
export function useImport(email: string) {
  const [file, setFile] = useState<File | null>(null)
  const [stage, setStage] = useState<Stage>({ kind: "choose", problem: null })
  const [tested, setTested] = useState<Tested | null>(null)
  const [progress, setProgress] = useState<Progress>(NO_PROGRESS)
  const running = useRef<AbortController | null>(null)
  const target = useRef<ImportTarget | null>(null)
  // The file the import is in, where Continue starts again.
  const entry = useRef(0)
  const shown = useRef(true)

  useEffect(() => {
    shown.current = true
    return () => {
      shown.current = false
      running.current?.abort()
      target.current?.seed.fill(0)
      target.current = null
    }
  }, [])

  function choose(chosen: File) {
    setFile(chosen)
    setStage({ kind: "choose", problem: null })
  }

  function begin() {
    running.current?.abort()
    const controller = new AbortController()
    running.current = controller
    return controller
  }

  async function test(chosen: File) {
    const controller = begin()
    const now = Math.floor(Date.now() / 1000)
    setFile(chosen)
    setTested(null)
    setStage({ kind: "testing", done: 0, total: 0 })
    try {
      const entries = await openExport(chosen)
      const result = await survey(chosen, entries, now, controller.signal, (done) => {
        if (running.current === controller) setStage({ kind: "testing", done, total: entries.length })
      })
      if (running.current !== controller) return
      setTested({ entries, survey: result, now })
      setProgress(NO_PROGRESS)
      setStage({ kind: "tested" })
    } catch (error) {
      if (running.current === controller) setStage({ kind: "choose", problem: fileProblem(error) })
    } finally {
      if (running.current === controller) running.current = null
    }
  }

  function cancelTest() {
    running.current?.abort()
    running.current = null
    setStage({ kind: "choose", problem: null })
  }

  async function start(password: string): Promise<string | null> {
    let keys
    try {
      keys = await passwordKeys(email, password)
    } catch {
      return passwordMessage({ kind: "failed" }, STARTING)
    }
    const opened = await unlockWith(keys)
    if (opened.kind !== "ok") return unlockMessage(opened, STARTING)
    const created = await createImport(keys.loginKey)
    if (created.kind !== "ok" || !shown.current) {
      opened.recoveryKey.fill(0)
      return created.kind === "ok" ? null : passwordMessage(created, STARTING)
    }
    target.current = {
      seed: opened.recoveryKey,
      account: opened.account,
      device: created.id,
      zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      read: readDays,
      upload: (blocks) => uploadImportBatch(created.token, blocks),
      wait: async (seconds, signal) => {
        setStage({ kind: "running", waitSeconds: seconds, pausing: false })
        await wait(seconds, signal)
        setStage({ kind: "running", waitSeconds: null, pausing: false })
      }
    }
    go(0)
    return null
  }

  async function go(from: number) {
    if (!file || !tested || !target.current) return
    const controller = begin()
    setStage({ kind: "running", waitSeconds: null, pausing: false })
    setProgress((now) => ({ ...now, start: { at: Date.now(), done: doneOf(now.tallies) } }))
    const before = progress.tallies.get(from)
    const report = (at: number, read: Map<string, Tally>) => {
      entry.current = at
      const months = at === from ? afterPause(before, read) : read
      setProgress((now) => ({ ...now, tallies: new Map(now.tallies).set(at, months) }))
    }
    try {
      await runImport(file, tested.entries, from, target.current, controller.signal, report, tested.now)
      target.current.seed.fill(0)
      target.current = null
      setStage({ kind: "done" })
    } catch (error) {
      if (running.current === controller) {
        setStage({ kind: "paused", problem: controller.signal.aborted ? null : importProblem(error) })
      }
    } finally {
      if (running.current === controller) running.current = null
    }
  }

  function pause() {
    running.current?.abort()
    setStage((now) => (now.kind === "running" ? { ...now, pausing: true } : now))
  }

  function another() {
    setFile(null)
    setTested(null)
    setProgress(NO_PROGRESS)
    setStage({ kind: "choose", problem: null })
  }

  return {
    file,
    choose,
    stage,
    tested,
    progress,
    test,
    cancelTest,
    start,
    pause,
    resume: () => go(entry.current),
    another
  }
}
