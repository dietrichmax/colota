/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { scriptUrl } from "../trustedTypes.ts"
import workerUrl from "./worker.ts?worker&url"

/** Derives the login key in a worker, so the page keeps drawing while Argon2id runs. */
export function loginKey(email: string, password: string): Promise<string> {
  const worker = new Worker(scriptUrl(new URL(workerUrl, location.href)), { type: "module" })
  let timer: ReturnType<typeof setTimeout> | undefined
  return new Promise<string>((resolve, reject) => {
    const fail = () => reject(new Error("The login key could not be derived"))
    // A phone low on memory can end the worker without an error event.
    timer = setTimeout(fail, 60_000)
    worker.onmessage = ({ data }: MessageEvent<string>) => resolve(data)
    worker.onerror = fail
    worker.onmessageerror = fail
    worker.postMessage({ email, password })
  }).finally(() => {
    clearTimeout(timer)
    worker.terminate()
  })
}
