/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { type FormEvent, useLayoutEffect, useRef, useState } from "react"
import { type ImmichKey, readImmichAccount } from "../../../api/immich.ts"
import { tooManyAttempts } from "../../../utils/tooManyAttempts.ts"
import { Button } from "../../ui/Button.tsx"
import { Dialog } from "../../ui/Dialog.tsx"
import { ErrorMessage } from "../../ui/ErrorMessage.tsx"
import { TextField } from "../../ui/TextField.tsx"
import { missingText, NEEDED_TEXT, UPLOAD } from "./keyText.ts"

/** Null when the key can show photos, else what to fix. */
async function problemOf(key: ImmichKey, onFailed: () => void): Promise<string | null> {
  const check = await readImmichAccount(key)
  if (check.kind === "refused") return "Immich doesn't accept this API key."
  if (check.kind === "limited") return tooManyAttempts(check.retryAfterSeconds)
  if (check.kind === "failed") {
    onFailed()
    return "Checking didn't work. Try again."
  }
  const missing = missingText(check.account)
  return missing && `This API key is missing ${missing}. Change its permissions in Immich and try again.`
}

type Props = {
  change: boolean
  /** The server's `connection`, which tells it which Immich the key is for. */
  connection: string
  onKey: (key: string) => Promise<void>
  /** Called when a check fails, so the page reads the server's Immich again. An admin may have changed it. */
  onFailed: () => void
  onClose: () => void
}

/** Asks for the user's Immich API key and stores it once Immich has accepted it. */
export function ApiKeyDialog({ change, connection, onKey, onFailed, onClose }: Props) {
  const ref = useRef<HTMLDialogElement>(null)
  const [checking, setChecking] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useLayoutEffect(() => ref.current?.showModal(), [])

  async function connect(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const key = String(new FormData(event.currentTarget).get("key")).trim()
    setChecking(true)
    setError(null)
    try {
      const problem = await problemOf({ key, connection }, onFailed)
      if (!problem) {
        await onKey(key)
        ref.current?.close()
        return
      }
      setError(problem)
    } catch {
      setError("Saving didn't work. Try again.")
    }
    setChecking(false)
  }

  return (
    <Dialog ref={ref} title={change ? "Change API key" : "Connect Immich"} busy={checking} onClose={onClose}>
      <form className="form-stack" onSubmit={connect}>
        <TextField
          label="API key"
          name="key"
          maxLength={200}
          required
          autoFocus
          autoComplete="off"
          spellCheck={false}
          hint={`Create one in Immich under Account Settings, API Keys, with ${NEEDED_TEXT}. Add ${UPLOAD} to upload photos from Colota.`}
        />
        {error && <ErrorMessage>{error}</ErrorMessage>}
        <div className="actions">
          <Button variant="plain" onClick={() => ref.current?.close()} disabled={checking}>
            Cancel
          </Button>
          <Button type="submit" disabled={checking}>
            {checking ? "Checking…" : change ? "Save" : "Connect"}
          </Button>
        </div>
      </form>
    </Dialog>
  )
}
