/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { useState } from "react"
import { SelectField } from "../../ui/SelectField.tsx"

/** The apps whose export the import reads. */
const APPS = [["dawarich", "Dawarich"]] as const

export function ImportAppField() {
  const [app, setApp] = useState<string>(APPS[0][0])
  return <SelectField label="App" value={app} options={APPS} onChange={setApp} />
}
