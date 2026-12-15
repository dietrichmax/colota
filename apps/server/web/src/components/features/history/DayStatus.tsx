/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { type ReactNode, useState } from "react"
import type { DayState } from "../../../history/dayState.ts"
import { type DateRange, rangeAround, spanOf } from "../../../history/range.ts"
import { Button } from "../../ui/Button.tsx"
import { rangeText, shortDate } from "../../../utils/dates.ts"
import { CopyButton } from "../../ui/CopyButton.tsx"
import { failureReport, failureText } from "./dayStatusText.ts"
import {
  CalendarIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  PhoneIcon,
  RefreshIcon,
  WarningIcon
} from "../../ui/icons.tsx"
import "./DayStatus.css"

type Props = {
  state: Exclude<DayState, { kind: "points" }>
  range: DateRange
  today: string
  /** The server's version, for the error report. */
  version: string
  onPick: (range: DateRange) => void
  onRetry: () => void
  onAddPhone: () => void
  onImport: () => void
  onOpenTrash: () => void
}

type CardProps = {
  error?: boolean
  icon: ReactNode
  title: string
  text: string
  children: ReactNode
}

export function StatusCard({ error, icon, title, text, children }: CardProps) {
  return (
    <div className="day-status floating" role={error ? "alert" : "status"}>
      <div className="day-status-heading">
        <span className={error ? "day-status-icon error" : "day-status-icon"}>{icon}</span>
        <h2>{title}</h2>
      </div>
      <p className="day-status-text">{text}</p>
      {children}
    </div>
  )
}

type Failed = Extract<DayState, { kind: "failed" }>

type FailureProps = { failure: Failed; single: boolean; version: string; onRetry: () => void }

export function FailureCard({ failure, single, version, onRetry }: FailureProps) {
  const [details, setDetails] = useState(false)
  // Once per failure, which remounts the card.
  const [report] = useState(() => failureReport(failure, version))
  return (
    <StatusCard
      error
      icon={<WarningIcon size={24} />}
      title={single ? "This day couldn't be loaded" : "These days couldn't be loaded"}
      text={failureText(failure)}
    >
      <div className="actions">
        <Button onClick={onRetry}>
          <RefreshIcon />
          Try again
        </Button>
        <button
          type="button"
          className="day-status-link"
          aria-expanded={details}
          aria-controls="day-status-details"
          onClick={() => setDetails(!details)}
        >
          {details ? "Hide details" : "Show details"}
        </button>
      </div>
      {details && (
        <div id="day-status-details" className="day-status-details">
          <pre>{report}</pre>
          <CopyButton text={report} variant="plain" label="Copy error report" />
        </div>
      )}
    </StatusCard>
  )
}

/** What the map area shows instead of points: loading, nothing recorded yet, empty days or a failed load. */
export function DayStatus({ state, range, today, version, onPick, onRetry, onAddPhone, onImport, onOpenTrash }: Props) {
  const single = range.from === range.to
  const name = rangeText(range, today)
  switch (state.kind) {
    case "loading":
      return (
        <p className="day-status-loading floating" aria-hidden="true">
          Loading {name}
        </p>
      )
    case "none":
      return (
        <StatusCard
          icon={<PhoneIcon size={24} />}
          title="No points yet"
          text="Points show up here a few minutes after your phone sends its first batch."
        >
          <div className="actions">
            <Button onClick={onAddPhone}>Add a phone</Button>
            <button type="button" className="day-status-link" onClick={onImport}>
              Import older history
            </button>
          </div>
        </StatusCard>
      )
    case "empty": {
      const earlier = state.earlier && rangeAround(range, state.earlier)
      const later = state.later && rangeAround(range, state.later)
      const pickText = (next: DateRange) => (next.from === next.to ? shortDate(next.from) : spanOf(next, today))
      return (
        <StatusCard
          icon={<CalendarIcon size={24} />}
          title={single ? `No points on ${name}` : `No points in ${name}`}
          text={
            state.trashed
              ? `${single ? "This day is" : "These days are"} in the trash.`
              : single
                ? "Nothing from this day has reached the server."
                : "Nothing from these days has reached the server."
          }
        >
          {(earlier || later || state.trashed > 0) && (
            <div className="actions">
              {state.trashed > 0 && <Button onClick={onOpenTrash}>Open trash</Button>}
              {earlier && (
                <Button variant="plain" onClick={() => onPick(earlier)}>
                  <ChevronLeftIcon />
                  {pickText(earlier)}
                </Button>
              )}
              {later && (
                <Button variant="plain" onClick={() => onPick(later)}>
                  {pickText(later)}
                  <ChevronRightIcon />
                </Button>
              )}
            </div>
          )}
        </StatusCard>
      )
    }
    case "failed":
      return <FailureCard failure={state} single={single} version={version} onRetry={onRetry} />
  }
}
