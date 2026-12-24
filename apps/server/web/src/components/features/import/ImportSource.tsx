/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { useRef } from "react"
import { Button } from "../../ui/Button.tsx"
import { sizeText } from "../../../utils/sizeText.ts"
import "./ImportSource.css"

type Props = { file: File | null; onFile: (file: File) => void }

/** How to get the export and the file picked. */
export function ImportSource({ file, onFile }: Props) {
  const input = useRef<HTMLInputElement>(null)

  return (
    <div className="import-source">
      <h2>Dawarich export</h2>
      <ol className="import-steps">
        <li>In Dawarich, open your account settings and click Export my data.</li>
        <li>Once the export is ready on the Exports page, download the ZIP.</li>
        <li>Choose it here without unpacking it.</li>
      </ol>
      <div className="actions">
        <Button variant="secondary" onClick={() => input.current!.click()}>
          Choose file
        </Button>
        {file && (
          <span className="import-file">
            {file.name} <span className="import-file-size">{sizeText(file.size)}</span>
          </span>
        )}
        <input
          ref={input}
          type="file"
          accept=".zip,application/zip"
          hidden
          onChange={(event) => {
            const picked = event.target.files?.[0]
            event.target.value = ""
            if (picked) onFile(picked)
          }}
        />
      </div>
      <p className="import-source-note">
        Copies the points. This browser reads the file and encrypts them before they reach Colota Server, so the file
        itself is never uploaded.
      </p>
    </div>
  )
}
