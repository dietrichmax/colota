/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { localDate, zoneOf } from "../../../history/points.ts"
import { spanOf } from "../../../history/range.ts"
import type { TrashContent, TrashedTimes, TrashEntry } from "../../../history/trash.ts"
import { dayOf, rangeText } from "../../../utils/dates.ts"
import { clock } from "./entryText.ts"
import { pointsText } from "./pointText.ts"

/** A line of the trash: one entry, or the single points of one local date that go for good on the same day. */
export type TrashRow = {
  ids: string[]
  title: string
  status: string
  due: boolean
}

const NAMES = { trip: "Trip", span: "Time span", point: "Point" }

export const entriesText = (count: number) => (count === 1 ? "1 entry" : `${count.toLocaleString()} entries`)

/** The rows of the trash in the order of its entries. */
export function trashRows(entries: TrashEntry[], now: number, today: string): TrashRow[] {
  const goes = ({ purgeAt }: TrashEntry) =>
    Date.parse(purgeAt) <= now ? "waiting for your phone to delete it" : `deleted for good on ${dayOf(purgeAt)}`
  const groups = new Map<string, TrashEntry[]>()
  for (const entry of entries) {
    const key = entry.content?.kind === "point" ? `${dateText(entry.content, today)}/${goes(entry)}` : entry.id
    const group = groups.get(key)
    if (group) group.push(entry)
    else groups.set(key, [entry])
  }
  return [...groups.values()].map((group) => {
    const [first] = group
    const { content } = first
    const row = { ids: group.map(({ id }) => id), due: Date.parse(first.purgeAt) <= now }
    if (!content) return { ...row, title: "Entry couldn't be opened", status: "Its points still show" }
    if (content.kind !== "point") {
      return { ...row, title: titleOf(content, today), status: `${pointsText(content.points)}, ${goes(first)}` }
    }
    const title =
      group.length > 1 ? `${pointsText(group.length)} · ${dateText(content, today)}` : titleOf(content, today)
    return { ...row, title, status: goes(first).replace(/^./, (letter) => letter.toUpperCase()) }
  })
}

function titleOf(content: TrashContent, today: string): string {
  if (content.kind === "days") return rangeText(content, today)
  const zone = zoneOf({ zoneName: content.zone })
  const from = clock(startOf(content), zone)
  const to = clock(Math.max(...content.ranges.flat()), zone)
  return `${NAMES[content.kind]} · ${dateText(content, today)}, ${from === to ? from : `${from}–${to}`}`
}

function dateText(content: TrashedTimes, today: string): string {
  const date = localDate({ at: startOf(content), zoneName: content.zone })
  return spanOf({ from: date, to: date }, today)
}

const startOf = ({ ranges }: TrashedTimes) => Math.min(...ranges.flat())
