/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { useCallback, useLayoutEffect, useState } from "react"
import { flushSync } from "react-dom"
import { MAP_STYLE_URL_LIGHT } from "../../../../../packages/shared/src/map.ts"
import { type Basemap, type MapLayer, readMap } from "../api.ts"
import { BasemapForm } from "../components/features/map/BasemapForm.tsx"
import { LayerIcon } from "../components/features/map/LayerIcon.tsx"
import { MapLayerForm } from "../components/features/map/MapLayerForm.tsx"
import { Button } from "../components/ui/Button.tsx"
import { ErrorMessage } from "../components/ui/ErrorMessage.tsx"
import { MapIcon, PlusIcon } from "../components/ui/icons.tsx"
import { ListRow } from "../components/ui/ListRow.tsx"
import { Rows } from "../components/ui/Rows.tsx"
import { Snackbar } from "../components/ui/Snackbar.tsx"
import { useLoad } from "../hooks/useLoad.ts"

const ADD_ID = "map-layer-add"
const editId = (id: string) => `map-edit-${id}`

const basemapStatus = (map: Basemap | null) => `${new URL(map?.style ?? MAP_STYLE_URL_LIGHT).host} · Shown by default`

const layerStatus = ({ type, url, minZoom, maxZoom }: MapLayer) =>
  `${new URL(url).host} · ${type === "style" ? "Map style" : `Raster tiles · Zoom ${minZoom}–${maxZoom}`}`

type Props = {
  /** Titles the page while an editor is open, null once the list is back. */
  onTitle: (title: string | null) => void
}

/** The maps everyone on the server can show. Only admins open this section. */
export function MapTab({ onTitle }: Props) {
  const { data, failed, reload } = useLoad(readMap)
  // The layer and not its id, so a late delete can't turn its open editor into one for a new layer.
  const [editing, setEditing] = useState<"basemap" | "new" | MapLayer | null>(null)
  const [changed, setChanged] = useState(false)
  const title = editing === null ? null : editing === "basemap" ? "Basemap" : "Map layer"
  useLayoutEffect(() => {
    onTitle(title)
    return () => onTitle(null)
  }, [title, onTitle])
  const closeNote = useCallback(() => setChanged(false), [])

  function open(map: "basemap" | "new" | MapLayer) {
    setEditing(map)
    setChanged(false)
  }

  function stored() {
    setChanged(true)
    reload()
  }

  function close(focusId: string) {
    // Drawn at once: after an answer from the server React may draw the list later than the next frame.
    flushSync(() => setEditing(null))
    document.getElementById(focusId)?.focus()
  }

  if (failed && !editing) {
    return <ErrorMessage onRetry={reload}>Loading the map settings didn't work.</ErrorMessage>
  }
  if (data === undefined) return null
  if (editing === "basemap") {
    return <BasemapForm map={data.map} onStored={stored} onClose={() => close(editId(editing))} />
  }
  if (editing) {
    const layer = editing === "new" ? null : editing
    return (
      <MapLayerForm
        layer={layer}
        onStored={stored}
        onDeleted={() => close(ADD_ID)}
        onClose={() => close(layer ? editId(layer.id) : ADD_ID)}
      />
    )
  }

  const edit = (map: "basemap" | MapLayer) => {
    const { id, name } = map === "basemap" ? { id: map, name: map } : map
    return (
      <Button variant="plain" id={editId(id)} aria-label={`Edit ${name}`} onClick={() => open(map)}>
        Edit
      </Button>
    )
  }
  return (
    <>
      <Rows
        label="Everyone on this server"
        titled
        action={
          <Button id={ADD_ID} onClick={() => open("new")}>
            <PlusIcon />
            Add layer
          </Button>
        }
        footer="Saving leaves the maps already open as they are. They change once the page loads again."
      >
        <ListRow icon={<MapIcon />} title="Basemap" status={basemapStatus(data.map)} actions={edit("basemap")} />
        {data.layers.map((layer) => (
          <ListRow
            key={layer.id}
            icon={<LayerIcon type={layer.type} />}
            title={layer.name}
            status={layerStatus(layer)}
            actions={edit(layer)}
          />
        ))}
      </Rows>
      {changed && (
        <Snackbar
          message="Reload the page to see the change on the map"
          action={{ label: "Reload", onClick: () => location.reload() }}
          onClose={closeNote}
        />
      )}
    </>
  )
}
