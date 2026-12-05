/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { type ReactNode, useState } from "react"
import type { DayState } from "../history/dayState.ts"
import { Button } from "./Button.tsx"
import { longDate, shortDate } from "./dates.ts"
import { failureText } from "./dayStatusText.ts"
import { CalendarIcon, ChevronLeftIcon, ChevronRightIcon, PhoneIcon, RefreshIcon, WarningIcon } from "./icons.tsx"
import "./DayStatus.css"

type Props = {
  state: Exclude<DayState, { kind: "points" }>
  date: string
  onPick: (date: string) => void
  onRetry: () => void
  onAddPhone: () => void
}

type CardProps = {
  tone: "primary" | "quiet" | "error"
  icon: ReactNode
  title: string
  text: string
  children: ReactNode
}

function StatusCard({ tone, icon, title, text, children }: CardProps) {
  return (
    <div className="day-status floating" role={tone === "error" ? "alert" : "status"}>
      <div className="day-status-heading">
        <span className={`day-status-icon ${tone}`}>{icon}</span>
        <h2>{title}</h2>
      </div>
      <p className="day-status-text">{text}</p>
      {children}
    </div>
  )
}

/** What the map area shows instead of a day's points: loading, nothing recorded yet, an empty day or a failed load. */
export function DayStatus({ state, date, onPick, onRetry, onAddPhone }: Props) {
  const [details, setDetails] = useState(false)

  switch (state.kind) {
    case "loading":
      return (
        <p className="day-status-loading floating" aria-hidden="true">
          Loading {longDate(date)}
        </p>
      )
    case "none":
      return (
        <StatusCard
          tone="primary"
          icon={<PhoneIcon />}
          title="No points yet"
          text="Points show up here a few minutes after your phone sends its first batch."
        >
          <div className="actions">
            <Button onClick={onAddPhone}>Add a phone</Button>
          </div>
        </StatusCard>
      )
    case "empty":
      return (
        <StatusCard
          tone="quiet"
          icon={<CalendarIcon />}
          title={`No points on ${longDate(date)}`}
          text="Nothing from this day has reached the server."
        >
          {(state.earlier || state.later) && (
            <div className="actions">
              {state.earlier && (
                <Button variant="outlined" onClick={() => onPick(state.earlier!)}>
                  <ChevronLeftIcon />
                  {shortDate(state.earlier)}
                </Button>
              )}
              {state.later && (
                <Button variant="outlined" onClick={() => onPick(state.later!)}>
                  {shortDate(state.later)}
                  <ChevronRightIcon />
                </Button>
              )}
            </div>
          )}
        </StatusCard>
      )
    case "failed":
      return (
        <StatusCard tone="error" icon={<WarningIcon />} title="This day couldn't be loaded" text={failureText(state)}>
          <div className="actions">
            <Button onClick={onRetry}>
              <RefreshIcon />
              Try again
            </Button>
            <button
              type="button"
              className="day-status-toggle"
              aria-expanded={details}
              aria-controls="day-status-details"
              onClick={() => setDetails(!details)}
            >
              {details ? "Hide details" : "Show details"}
            </button>
          </div>
          {details && (
            <code id="day-status-details" className="day-status-details">
              {state.detail}
            </code>
          )}
        </StatusCard>
      )
  }
}
