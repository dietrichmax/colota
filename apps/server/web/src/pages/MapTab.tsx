/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { useCallback, useState } from "react"
import { flushSync } from "react-dom"
import type { MapLayer, MapSource } from "../api/map.ts"
import { basemapHost } from "../components/features/map/basemapHost.ts"
import { BasemapForm } from "../components/features/map/BasemapForm.tsx"
import { MapLayerForm } from "../components/features/map/MapLayerForm.tsx"
import type { SectionHead } from "../components/features/settings/SettingsHead.tsx"
import { Button } from "../components/ui/Button.tsx"
import { ErrorMessage } from "../components/ui/ErrorMessage.tsx"
import { ListRow } from "../components/ui/ListRow.tsx"
import { Rows } from "../components/ui/Rows.tsx"
import { Snackbar } from "../components/ui/Snackbar.tsx"
import { type Load, useFresh } from "../hooks/useLoad.ts"

const ADD_ID = "map-layer-add"
const editId = (id: string) => `map-edit-${id}`

const layerStatus = ({ type, url, minZoom, maxZoom }: MapLayer) =>
  `${new URL(url).host}, ${type === "style" ? "map style" : `zoom ${minZoom}–${maxZoom}`}`

type Props = { head: SectionHead; map: Load<MapSource | null> }

/** The maps everyone on the server can show. Only admins open this section. */
export function MapTab({ head, map }: Props) {
  const { data, failed, reload } = map
  useFresh(map)
  // The layer and not its id, so a late delete can't turn its open editor into one for a new layer.
  const [editing, setEditing] = useState<"basemap" | "new" | MapLayer | null>(null)
  const [changed, setChanged] = useState(false)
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

  if (!data || (failed && !editing)) {
    return (
      <>
        {head()}
        {failed && <ErrorMessage onRetry={reload}>Loading the map settings didn't work.</ErrorMessage>}
      </>
    )
  }
  if (editing) {
    const layer = typeof editing === "string" ? null : editing
    const leave = () => close(editing === "new" ? ADD_ID : editId(layer?.id ?? "basemap"))
    return (
      <>
        {head({
          title: editing === "basemap" ? "Basemap" : (layer?.name ?? "Add a layer"),
          back: { label: "Map", onClick: leave }
        })}
        {editing === "basemap" ? (
          <BasemapForm map={data.map} onStored={stored} onClose={leave} />
        ) : (
          <MapLayerForm layer={layer} onStored={stored} onDeleted={() => close(ADD_ID)} onClose={leave} />
        )}
      </>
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
      {head({
        action: (
          <Button variant="plain" id={ADD_ID} onClick={() => open("new")}>
            Add a layer
          </Button>
        )
      })}
      <Rows label="Maps" text="The maps everyone on this server can choose from.">
        <ListRow title="Basemap" status={`${basemapHost(data.map)}, shown by default`} actions={edit("basemap")} />
        {data.layers.map((layer) => (
          <ListRow key={layer.id} title={layer.name} status={layerStatus(layer)} actions={edit(layer)} />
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
