/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { MAP_STYLE_URL_LIGHT } from "../../../../../../../packages/shared/src/map.ts"
import type { Basemap } from "../../../api/map.ts"

/** Where the basemap comes from, which is maps.mxd.codes unless an admin set another. */
export const basemapHost = (map: Basemap | null) => new URL(map?.style ?? MAP_STYLE_URL_LIGHT).host
