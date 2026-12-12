/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { Row, Rows } from "../components/ui/Rows.tsx"

/** The server's version; backups come in a later version. */
export function BackupsTab({ version }: { version: string }) {
  return (
    <>
      <Rows label="This server" titled>
        <Row label="Version">{version}</Row>
      </Rows>
      <p className="subtitle">Backups come in a later version.</p>
    </>
  )
}
