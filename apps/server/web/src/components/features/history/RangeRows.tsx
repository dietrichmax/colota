/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { ReactNode } from "react"
import { distance } from "./entryText.ts"
import { HistoryRow } from "./HistoryRow.tsx"
import type { RangeRow } from "./rangeRowsOf.ts"
import "./RangeRows.css"

type Props = {
  rows: RangeRow[]
  /** Puts the text between the name and the distance, for a list too long for two lines a row. */
  oneLine?: boolean
  /** The picked row's key; left out where a press opens the row's own range. */
  picked?: string | null
  onPress: (key: string) => void
  actions?: ReactNode
}

/** The days or months of a range with the places of each and its distance. */
export function RangeRows({ rows, oneLine = false, picked, onPress, actions }: Props) {
  return (
    <ol className="history-rows range-rows" data-one-line={oneLine}>
      {rows.map(({ key, name, label, meters, text, more }) => (
        <HistoryRow
          key={key}
          picked={picked === undefined ? undefined : picked === key}
          label={label}
          disabled={meters === null}
          onPress={() => onPress(key)}
          actions={actions}
        >
          <span className="range-row">
            <span className="range-row-name">{name}</span>
            {text && (
              <span className="range-row-text">
                <span>{text}</span>
                {more && <span className="range-row-more">{more}</span>}
              </span>
            )}
            <span className="range-row-value">{meters === null ? "No points" : distance(meters)}</span>
          </span>
        </HistoryRow>
      ))}
    </ol>
  )
}
