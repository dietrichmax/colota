/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { MapLayer } from "../../../api/map.ts"
import { IconButton } from "../../ui/IconButton.tsx"
import { ImageIcon, LayersIcon, MapIcon, SettingsIcon } from "../../ui/icons.tsx"
import { Menu } from "../../ui/Menu.tsx"
import { LayerIcon } from "./LayerIcon.tsx"
import { BASEMAP_HOST, LAYERS } from "./mapSetup.ts"

type Props = {
  /** The layer the map shows, null for the basemap. */
  layer: MapLayer | null
  onPick: (layer: MapLayer | null) => void
  /** Switches the photos on the map, left out where it has none to show. */
  photos?: { on: boolean; onSwitch: (on: boolean) => void }
  /** Opens the layers in Settings, for an admin. */
  onManage?: () => void
}

/** Switches between the basemap and the layers, and photos on or off; absent while there is nothing to switch. */
export function MapLayersMenu({ layer, onPick, photos, onManage }: Props) {
  if (!LAYERS.length && !photos) return null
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
        ...(photos
          ? [{ label: "Photos", icon: <ImageIcon />, on: photos.on, onSelect: () => photos.onSwitch(!photos.on) }]
          : []),
        ...(onManage
          ? [{ label: "Manage layers in Settings", icon: <SettingsIcon size={20} />, onSelect: onManage }]
          : [])
      ]}
    />
  )
}
