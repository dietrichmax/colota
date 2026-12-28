/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { MapLayer } from "../../../api/map.ts"
import { ImageIcon, MapIcon } from "../../ui/icons.tsx"

export const LayerIcon = ({ type }: { type: MapLayer["type"] }) => (type === "style" ? <MapIcon /> : <ImageIcon />)
