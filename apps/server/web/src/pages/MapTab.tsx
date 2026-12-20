/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { useCallback, useLayoutEffect, useState } from "react"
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

const basemapStatus = (map: Basemap | null) => `${map ? new URL(map.style).host : "maps.mxd.codes"} · Shown by default`

const layerStatus = ({ type, url, minZoom, maxZoom }: MapLayer) =>
  `${new URL(url).host} · ${type === "style" ? "Map style" : `Raster tiles · Zoom ${minZoom}–${maxZoom}`}`

type Props = {
  admin: boolean
  /** Titles the page while an editor is open, null once the list is back. */
  onTitle: (title: string | null) => void
  onSignedOut: () => void
}

/** The maps everyone on the server can show, which only admins change. */
export function MapTab({ admin, onTitle, onSignedOut }: Props) {
  const { data, failed, reload } = useLoad(readMap)
  // "basemap", "new" or the id of a layer.
  const [editing, setEditing] = useState<string | null>(null)
  const [changed, setChanged] = useState(false)
  const title = editing === null ? null : editing === "basemap" ? "Basemap" : "Map layer"
  useLayoutEffect(() => {
    onTitle(title)
    return () => onTitle(null)
  }, [title, onTitle])
  const closeNote = useCallback(() => setChanged(false), [])

  function close(saved: boolean, focusId = editing === "new" ? ADD_ID : editId(editing!)) {
    setEditing(null)
    setChanged(saved)
    if (saved) reload()
    requestAnimationFrame(() => document.getElementById(focusId)?.focus())
  }

  if (failed) {
    return (
      <ErrorMessage>
        Loading the map settings didn't work.{" "}
        <Button variant="plain" onClick={reload}>
          Try again
        </Button>
      </ErrorMessage>
    )
  }
  if (data === undefined) return null
  const form = { onClose: (saved: boolean) => close(saved), onSignedOut }
  if (editing === "basemap") return <BasemapForm map={data.map} {...form} />
  if (editing) {
    const layer = data.layers.find(({ id }) => id === editing) ?? null
    return <MapLayerForm layer={layer} onDeleted={() => close(true, ADD_ID)} {...form} />
  }

  const edit = (id: string, name: string) =>
    admin && (
      <Button variant="plain" id={editId(id)} aria-label={`Edit ${name}`} onClick={() => setEditing(id)}>
        Edit
      </Button>
    )
  return (
    <>
      <Rows
        label="Everyone on this server"
        titled
        action={
          admin && (
            <Button id={ADD_ID} onClick={() => setEditing("new")}>
              <PlusIcon />
              Add layer
            </Button>
          )
        }
        footer={admin && "Saving leaves the maps already open as they are. They change once the page loads again."}
      >
        <ListRow
          icon={<MapIcon />}
          title="Basemap"
          status={basemapStatus(data.map)}
          actions={edit("basemap", "basemap")}
        />
        {data.layers.map((layer) => (
          <ListRow
            key={layer.id}
            icon={<LayerIcon type={layer.type} />}
            title={layer.name}
            status={layerStatus(layer)}
            actions={edit(layer.id, layer.name)}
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
