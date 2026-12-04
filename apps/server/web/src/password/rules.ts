/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

export const MIN_PASSWORD_LENGTH = 12

export const isShortPassword = (password: string) => [...password.normalize("NFC")].length < MIN_PASSWORD_LENGTH

export const SHORT_PASSWORD_MESSAGE = `Use at least ${MIN_PASSWORD_LENGTH} characters for the password.`
