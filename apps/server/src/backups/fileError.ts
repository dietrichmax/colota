/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

/** The message for a file the server can't read or a folder it can't write, else the error itself. */
export function fileError(error: unknown, file: string | undefined, dir: string): Error {
  const { code, path } = error as NodeJS.ErrnoException
  if (file && path === file && code === "ENOENT") return new Error(`There is no file ${file}`)
  if (file && path === file && code === "EACCES") return new Error(`Can't read ${file}. It has to belong to user 65532`)
  if (path?.startsWith(dir) && ["ENOENT", "EACCES", "EROFS"].includes(code ?? "")) {
    return new Error(`Can't write to ${dir}. Mount a folder there that user 65532 may write to`)
  }
  return error instanceof Error ? error : new Error(String(error))
}
