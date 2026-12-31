/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { ReactNode } from "react"
import type { MapLayer } from "../../../api/map.ts"
import { IconButton } from "../../ui/IconButton.tsx"
import { HillshadeIcon, ImageIcon, LayersIcon, MapIcon, SettingsIcon, TerrainIcon } from "../../ui/icons.tsx"
import { Menu } from "../../ui/Menu.tsx"
import { LayerIcon } from "./LayerIcon.tsx"
import { BASEMAP_HOST, LAYERS } from "./mapSetup.ts"
import type { ElevationSwitch } from "../../../hooks/useElevation.ts"

type Props = {
  /** The layer the map shows, null for the basemap. */
  layer: MapLayer | null
  onPick: (layer: MapLayer | null) => void
  /** Switches the photos on the map, left out where it has none to show. */
  photos?: { on: boolean; onSwitch: (on: boolean) => void }
  /** Switches hillshade and 3D terrain, left out where they aren't offered. */
  elevation?: { hillshade: ElevationSwitch; terrain: ElevationSwitch }
  /** Opens the layers in Settings, for an admin. */
  onManage?: () => void
}

type OnMap = NonNullable<Props["photos"]> & { failed?: boolean }

const switchItem = (label: string, icon: ReactNode, { on, failed, onSwitch }: OnMap) => ({
  label,
  icon,
  sub: failed ? "Elevation data didn't load. Try again." : undefined,
  on,
  onSelect: () => onSwitch(!on)
})

/** Switches between the basemap and the layers, and what shows over them; absent while there is nothing to switch. */
export function MapLayersMenu({ layer, onPick, photos, elevation, onManage }: Props) {
  if (!LAYERS.length && !photos && !elevation) return null
  return (
    <Menu
      label="Map layers"
      trigger={(open) => (
        <IconButton label="Map layers" aria-haspopup="dialog" onClick={(event) => open(event.currentTarget)}>
          <LayersIcon />
        </IconButton>
      )}
      items={[
        { label: "Basemap", sub: BASEMAP_HOST, icon: <MapIcon />, current: !layer, onSelect: () => onPick(null) },
        ...LAYERS.map((option) => ({
          label: option.name,
          sub: new URL(option.url).host,
          icon: <LayerIcon type={option.type} />,
          current: option.id === layer?.id,
          onSelect: () => onPick(option)
        })),
        ...(photos ? [switchItem("Photos", <ImageIcon />, photos)] : []),
        ...(elevation
          ? [
              switchItem("Hillshade", <HillshadeIcon />, elevation.hillshade),
              switchItem("3D terrain", <TerrainIcon />, elevation.terrain)
            ]
          : []),
        ...(onManage
          ? [{ label: "Manage layers in Settings", icon: <SettingsIcon size={20} />, onSelect: onManage }]
          : [])
      ]}
    />
  )
}
