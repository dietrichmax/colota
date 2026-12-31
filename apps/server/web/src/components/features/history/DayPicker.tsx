/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { useRef, useState } from "react"
import {
  daysBetween,
  type DateRange,
  EARLIEST_DATE,
  MAX_DAYS,
  presetOf,
  presetRange,
  PRESETS,
  datesOf,
  rangeName,
  type Span,
  spanOf,
  stepLabel,
  stepRange
} from "../../../history/range.ts"
import { appliable, type CustomRange, markedOf, outOfReach, pickDay, rangeError } from "../../../history/customRange.ts"
import { Button } from "../../ui/Button.tsx"
import { Calendar } from "./Calendar.tsx"
import { RangeFields } from "./RangeFields.tsx"
import { useCloseBeside } from "../../../hooks/useCloseBeside.ts"
import { weekdayDate, shortDate } from "../../../utils/dates.ts"
import { IconButton } from "../../ui/IconButton.tsx"
import { ChevronDownIcon, ChevronLeftIcon, ChevronRightIcon } from "../../ui/icons.tsx"
import { SpanSwitch } from "./SpanSwitch.tsx"
import "./DayPicker.css"

type Props = {
  range: DateRange
  today: string
  onChange: (range: DateRange) => void
  /** On a phone, where Day, Week, Month and Year stand in the dialog, and the date leaves out this year. */
  onSpan?: (span: Span) => void
}

/** The shown day or range as the page's title, which opens a calendar and a computer's presets, with previous and next. */
export function DayPicker({ range, today, onChange, onSpan }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const closeBeside = useCloseBeside(dialog)
  const date = useRef<HTMLButtonElement>(null)
  // Raised on every open, so the calendar starts afresh at the shown range.
  const [opens, setOpens] = useState(0)
  // Forgotten on leaving History, so an import shows its days.
  const keptDays = useRef(new Map<string, Set<string>>())
  const [custom, setCustom] = useState<CustomRange | null>(null)
  // The month the calendar shows: the shown range's end, then a date typed into a field.
  const [shown, setShown] = useState(today)
  const single = range.from === range.to
  const name = single ? shortDate(range.from) : rangeName(range, today)
  const brief = single ? weekdayDate(range.from, today) : spanOf(range, today)
  const current = presetOf(range, today)
  const ready = custom && appliable(custom, today)
  // On a phone the custom range has a view of its own.
  const first = onSpan && !custom
  const error = custom && rangeError(custom, today)

  function show() {
    const box = date.current!.getBoundingClientRect()
    setCustom(null)
    setShown(range.to < today ? range.to : today)
    setOpens((n) => n + 1)
    dialog.current!.showModal()
    // Under the dates, moved left as far as the window needs.
    const room = document.documentElement.clientWidth - dialog.current!.offsetWidth - 16
    dialog.current!.style.setProperty("--anchor-top", `${box.bottom + 8}px`)
    dialog.current!.style.setProperty("--anchor-left", `${Math.max(16, Math.min(box.left, room))}px`)
  }
  const close = () => dialog.current!.close()
  function choose(next: DateRange) {
    onChange(next)
    close()
  }
  function toggleCustom() {
    // A range already shown opens for editing; a single day starts empty.
    const fits = range.from !== range.to && appliable({ first: range.from, last: range.to, hovered: null }, today)
    setCustom(custom ? null : { first: fits ? range.from : "", last: fits ? range.to : "", hovered: null })
  }
  function typed(next: CustomRange, date: string) {
    setCustom(next)
    if (date >= EARLIEST_DATE && date <= today) setShown(date)
  }

  return (
    <>
      <h1 className="day-title" id="day-title" tabIndex={-1}>
        <button
          ref={date}
          type="button"
          id="day-picker-date"
          className="pressable"
          aria-haspopup="dialog"
          aria-label={`${name}, choose dates`}
          onClick={show}
        >
          <span>{onSpan ? brief : single ? name : datesOf(range)}</span>
          <ChevronDownIcon size={16} />
        </button>
      </h1>
      <div className="day-steps">
        <IconButton label={stepLabel(range, -1)} onClick={() => onChange(stepRange(range, -1))}>
          <ChevronLeftIcon />
        </IconButton>
        <IconButton
          label={stepLabel(range, 1)}
          onClick={() => onChange(stepRange(range, 1))}
          disabled={range.to >= today}
        >
          <ChevronRightIcon />
        </IconButton>
      </div>
      <dialog ref={dialog} className="day-picker-dialog floating" aria-label="Choose dates" {...closeBeside}>
        <div className="day-picker-body" key={opens}>
          {!onSpan ? (
            <div className="day-picker-presets">
              {PRESETS.map(({ preset, label }) => (
                <button
                  key={preset}
                  type="button"
                  className="pressable"
                  aria-current={!custom && current === preset ? "true" : undefined}
                  onClick={() => choose({ ...presetRange(preset, today), preset })}
                >
                  {label}
                </button>
              ))}
              <button type="button" className="pressable" aria-pressed={custom !== null} onClick={toggleCustom}>
                Custom range
              </button>
            </div>
          ) : custom ? (
            <div className="day-picker-head">
              <IconButton label="Back" autoFocus onClick={toggleCustom}>
                <ChevronLeftIcon />
              </IconButton>
              <h2>Custom range</h2>
            </div>
          ) : (
            <SpanSwitch
              range={range}
              onPick={(span) => {
                onSpan(span)
                close()
              }}
            />
          )}
          <div className="day-picker-calendar">
            {custom && <RangeFields custom={custom} today={today} onChange={typed} />}
            <Calendar
              keptDays={opens ? keptDays.current : null}
              marked={custom ? markedOf(custom, today) : range}
              today={today}
              start={shown}
              isDisabled={(date) => (custom ? outOfReach(custom, date, today) : date > today)}
              onPick={(date) => (custom ? setCustom(pickDay(custom, date)) : choose({ from: date, to: date }))}
              onHover={(date) => custom?.first && !custom.last && setCustom({ ...custom, hovered: date })}
            />
            {!first && (
              <p className={error ? "day-picker-hint error" : "day-picker-hint"} role="status">
                {error ??
                  (!custom
                    ? "Pick a day or a range"
                    : !custom.first
                      ? "Pick or type the first day"
                      : !custom.last
                        ? `Pick the last day, up to ${MAX_DAYS} days`
                        : `${daysBetween(custom.first, custom.last) + 1} days`)}
              </p>
            )}
            <div className={first ? "actions apart" : "actions"}>
              {first && (
                <Button variant="plain" autoFocus onClick={toggleCustom}>
                  Custom range
                </Button>
              )}
              <Button variant="plain" onClick={close}>
                {first ? "Close" : "Cancel"}
              </Button>
              {custom && (
                <Button disabled={!ready} onClick={() => ready && choose(ready)}>
                  Apply
                </Button>
              )}
            </div>
          </div>
        </div>
      </dialog>
    </>
  )
}
