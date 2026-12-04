/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

export const MIN_PASSWORD_LENGTH = 12

export const isShortPassword = (password: string) => [...password.normalize("NFC")].length < MIN_PASSWORD_LENGTH
