/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { monthName } from "../../../import/progress.ts"
import { monthOf, type Survey } from "../../../import/run.ts"
import { Card } from "../../ui/Card.tsx"
import { Row, Rows } from "../../ui/Rows.tsx"
import "./ImportSummary.css"

/** What the test run found, and what of the export comes over. */
export function ImportSummary({ survey, points }: { survey: Survey; points: number }) {
  return (
    <aside className="import-aside">
      <Rows label="Test run result" titled>
        <Row label="Points">{points.toLocaleString()}</Row>
        <Row label="Days">{survey.days.toLocaleString()}</Row>
        {survey.first !== null && survey.last !== null && (
          <Row label="From">
            {monthName(monthOf(survey.first))} to {monthName(monthOf(survey.last))}
          </Row>
        )}
        {survey.skipped > 0 && (
          <Row label="Skipped, no time or position" warning>
            {survey.skipped.toLocaleString()}
          </Row>
        )}
        {survey.repeated > 0 && <Row label="Same second twice, first kept">{survey.repeated.toLocaleString()}</Row>}
      </Rows>
      <Card tight aria-labelledby="import-what-title">
        <h2 id="import-what-title">What comes over</h2>
        <p>
          The points only, one per second. Visits, places, speeds and the rest of the export are skipped. Trips are
          worked out from the points, as for your phone's, and times use this browser's time zone.
        </p>
      </Card>
    </aside>
  )
}
