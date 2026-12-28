/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { useRef } from "react"
import { sizeText } from "../../../utils/sizeText.ts"
import { Button } from "../../ui/Button.tsx"
import { Card } from "../../ui/Card.tsx"
import { ErrorMessage } from "../../ui/ErrorMessage.tsx"
import { ImportAppField } from "./ImportAppField.tsx"
import "./ImportSource.css"

type Props = { file: File | null; problem: string | null; onFile: (file: File) => void; onTest: (file: File) => void }

/** The app, how to get its export and the file picked. */
export function ImportSource({ file, problem, onFile, onTest }: Props) {
  const input = useRef<HTMLInputElement>(null)

  return (
    <Card>
      <ImportAppField />
      <ol className="numbered">
        <li>
          <span>
            In Dawarich's account settings, choose <strong>Export my data</strong>.
          </span>
        </li>
        <li>Download the ZIP from Exports. Leave it packed.</li>
        <li>Select the ZIP here.</li>
      </ol>
      <div className="import-file">
        {file && (
          <div className="import-file-name">
            {file.name}
            <div className="side-note">{sizeText(file.size)}</div>
          </div>
        )}
        <Button variant={file ? "plain" : "secondary"} onClick={() => input.current!.click()}>
          {file ? "Choose another file" : "Choose file"}
        </Button>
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
      <p className="card-text">Your browser reads the ZIP here. The test run sends no points to the server.</p>
      {problem && <ErrorMessage>{problem}</ErrorMessage>}
      <div className="actions">
        <Button disabled={!file} onClick={() => file && onTest(file)}>
          Start test run
        </Button>
      </div>
    </Card>
  )
}
