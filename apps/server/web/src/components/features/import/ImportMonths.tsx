/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { useId } from "react"
import { type MonthRow, monthName } from "../../../import/progress.ts"
import { Card } from "../../ui/Card.tsx"
import { CheckIcon } from "../../ui/icons.tsx"
import "./ImportMonths.css"

function Check({ row }: { row: MonthRow }) {
  switch (row.check) {
    case "same":
      return (
        <span className="import-check same">
          <CheckIcon />
          Same count
        </span>
      )
    case "differs":
      return <span className="import-check differs">Not the same</span>
    case "importing":
      return <span className="import-check importing">Importing, {Math.floor((row.onServer / row.inFile) * 100)}%</span>
    case "waiting":
      return <span className="import-check">Waiting</span>
  }
}

/** Points per month in the file beside those on Colota Server, so a month that didn't come over shows. */
export function ImportMonths({ rows, started }: { rows: MonthRow[]; started: boolean }) {
  const title = useId()
  return (
    <Card aria-labelledby={title}>
      <div>
        <h2 id={title}>Points per month</h2>
        <p className="card-text">Newest first</p>
      </div>
      <div className="import-months">
        <table>
          <thead>
            <tr>
              <th scope="col">Month</th>
              <th scope="col">In the file</th>
              <th scope="col">Colota Server</th>
              {started && (
                <th scope="col" className="import-check-col">
                  Check
                </th>
              )}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.month}>
                <th scope="row">{monthName(row.month)}</th>
                <td>{row.inFile.toLocaleString()}</td>
                <td>{started && row.onServer > 0 ? row.onServer.toLocaleString() : "–"}</td>
                {started && (
                  <td className="import-check-col">
                    <Check row={row} />
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  )
}
