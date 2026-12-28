/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { type MonthRow, monthName } from "../../../import/progress.ts"
import { Card } from "../../ui/Card.tsx"
import "./ImportMonths.css"

/** Points per month in the file beside those on Colota Server. */
export function ImportMonths({ rows }: { rows: MonthRow[] }) {
  return (
    <Card tight>
      <table className="import-months">
        <caption>Points per month</caption>
        <thead>
          <tr>
            <th scope="col">Month</th>
            <th scope="col">In file</th>
            <th scope="col">On server</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(({ month, inFile, onServer }) => (
            <tr key={month}>
              <th scope="row">{monthName(month)}</th>
              <td>{inFile.toLocaleString()}</td>
              <td>{onServer.toLocaleString()}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="side-note">On server counts new points and those your history already had. Months are in UTC.</p>
    </Card>
  )
}
