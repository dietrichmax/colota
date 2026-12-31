/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { Marker, type Map as MapLibre } from "maplibre-gl"
import { useEffect, useMemo, useReducer, useState } from "react"
import { createPortal } from "react-dom"
import type { Photo } from "../../../api/immich.ts"
import type { Entry } from "../../../history/timeline.ts"
import type { PhotoSource } from "../../../photos/photoAccess.ts"
import { photoSpots, type PhotoTile, photoTiles } from "../../../photos/photoTiles.ts"
import { PhotoDialog } from "../photos/PhotoDialog.tsx"
import { countText, timeText } from "../photos/photoText.ts"
import { Thumbnail } from "../photos/Thumbnail.tsx"
import "./MapPhotos.css"

export type EntryPhotosOnMap = {
  byEntry: ReadonlyMap<Entry, Photo[]>
  source: PhotoSource
  onHide: (photo: Photo) => Promise<boolean>
}

type TileProps = { map: MapLibre; tile: PhotoTile; source: PhotoSource; onOpen: () => void }

/** A tile's first photo with how many there are, over its spot. */
function MapPhoto({ map, tile: { at, atStay, photos }, source, onOpen }: TileProps) {
  const [box] = useState(() => document.createElement("div"))
  const count = photos.length
  const [longitude, latitude] = at

  useEffect(() => {
    // Clear of the stay's ring.
    const marker = new Marker({ element: box, anchor: "bottom", offset: [0, atStay ? -16 : -4] })
    marker.setLngLat([longitude, latitude]).addTo(map)
    return () => void marker.remove()
  }, [map, box, longitude, latitude, atStay])

  return createPortal(
    // Else the map also picks what lies under the tile.
    <div
      className="map-photo"
      onClick={(event) => event.stopPropagation()}
      onFocus={() => {
        if (!map.getBounds().contains(at)) map.panTo(at)
      }}
    >
      <Thumbnail
        photo={photos[0]}
        source={source}
        label={count > 1 ? `${countText(count)}, the first at ${timeText(photos[0])}` : undefined}
        onOpen={onOpen}
      />
      {count > 1 && <span className="map-photo-count">{count.toLocaleString()}</span>}
    </div>,
    box
  )
}

/** The photos of the stays and trips on a map. Those that would cover each other share a tile until the map zooms in. */
export function MapPhotos({ map, byEntry, source, onHide }: EntryPhotosOnMap & { map: MapLibre }) {
  const [moves, moved] = useReducer((count: number) => count + 1, 0)
  const [opened, setOpened] = useState<string[]>([])

  useEffect(() => {
    map.on("moveend", moved)
    return () => void map.off("moveend", moved)
  }, [map])

  const tiles = useMemo(() => photoTiles(photoSpots(byEntry), (at) => map.project(at)), [map, byEntry, moves])
  const shown = useMemo(
    () =>
      new Map([...byEntry].flatMap(([entry, photos]) => photos.map((photo) => [photo.id, { photo, entry }] as const))),
    [byEntry]
  )
  // One that was hidden leaves, and comes back with Undo.
  const open = opened.flatMap((id) => shown.get(id)?.photo ?? [])

  function close() {
    setOpened([])
    // The tile goes when its first photo was hidden, and the focus with it.
    requestAnimationFrame(() => {
      if (document.activeElement === document.body) map.getCanvas().focus()
    })
  }
  return (
    <>
      {tiles.map((tile) => (
        <MapPhoto
          key={tile.at.join()}
          map={map}
          tile={tile}
          source={source}
          onOpen={() => setOpened(tile.photos.map(({ id }) => id))}
        />
      ))}
      {open.length > 0 && (
        <PhotoDialog
          entryOf={(photo) => shown.get(photo.id)!.entry}
          photos={open}
          first={0}
          source={source}
          onHide={onHide}
          onClose={close}
        />
      )}
    </>
  )
}
