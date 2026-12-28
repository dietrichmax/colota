/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { Map as MapLibre } from "maplibre-gl"
import type { ComponentProps, RefObject } from "react"
import { CompassButton } from "./CompassButton.tsx"
import { FullScreenButton } from "./FullScreenButton.tsx"
import { MapLayersMenu } from "./MapLayersMenu.tsx"
import { ZoomButtons } from "./ZoomButtons.tsx"

type Props = ComponentProps<typeof MapLayersMenu> & {
  /** What the zoom and compass buttons move; null until the map is there and while its style, which another layer can fix, doesn't load. */
  map: MapLibre | null
  /** What goes on the whole screen; left out while the map has nothing to show there. */
  frame?: RefObject<HTMLElement | null>
  onFullScreen: () => void
}

/** The buttons over a map's top right corner. */
export function MapControls({ map, frame, onFullScreen, ...layers }: Props) {
  return (
    <div className="day-map-controls">
      <MapLayersMenu {...layers} />
      {frame && <FullScreenButton target={frame} onChange={onFullScreen} />}
      {map && (
        <>
          <ZoomButtons map={map} />
          <CompassButton map={map} />
        </>
      )}
    </div>
  )
}
