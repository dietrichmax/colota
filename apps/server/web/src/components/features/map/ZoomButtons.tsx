/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { Map as MapLibre } from "maplibre-gl"
import type { RefObject } from "react"
import { IconButton } from "../../ui/IconButton.tsx"
import { MinusIcon, PlusIcon } from "../../ui/icons.tsx"

export function ZoomButtons({ map }: { map: RefObject<MapLibre | null> }) {
  return (
    <div className="day-map-zoom">
      <IconButton label="Zoom in" onClick={() => map.current!.zoomIn()}>
        <PlusIcon />
      </IconButton>
      <IconButton label="Zoom out" onClick={() => map.current!.zoomOut()}>
        <MinusIcon />
      </IconButton>
    </div>
  )
}
