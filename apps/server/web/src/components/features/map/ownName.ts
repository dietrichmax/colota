/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

/**
 * A name for a source, layer or image the page adds, ending in a part no map style can know: a style's own source of
 * that name would get the history written into it and could send it to its host.
 */
export const own = (name: string) => `${name}-${crypto.randomUUID()}`
