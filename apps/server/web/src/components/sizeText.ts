/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

const UNITS = ["bytes", "KB", "MB", "GB", "TB"]

/** In steps of 1024, as COLOTA_USER_STORAGE_MB counts, so a limit of 1024 reads 1 GB; one decimal below 10. */
export function sizeText(bytes: number): string {
  let unit = 0
  let size = bytes
  while (size >= 1024 && unit < UNITS.length - 1) {
    size /= 1024
    unit++
  }
  const digits = unit > 0 && size < 10 ? 1 : 0
  return `${size.toLocaleString(undefined, { maximumFractionDigits: digits })} ${UNITS[unit]}`
}
