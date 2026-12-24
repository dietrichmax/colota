/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { useState } from "react"
import { deleteMapLayer, type MapLayer, storeMapLayer } from "../../../api.ts"
import { useMounted } from "../../../hooks/useMounted.ts"
import { Button } from "../../ui/Button.tsx"
import { ChipGroup } from "../../ui/ChipGroup.tsx"
import { ConfirmDialog } from "../../ui/ConfirmDialog.tsx"
import { TextField } from "../../ui/TextField.tsx"
import { MapForm, type MapFormProps, MapFormSection } from "./MapForm.tsx"

const TYPES: { value: MapLayer["type"]; label: string }[] = [
  { value: "style", label: "Map style" },
  { value: "raster", label: "Raster tiles" }
]

type Props = MapFormProps & { layer: MapLayer | null; onDeleted: () => void }

/** A layer, a new one while `layer` is null. */
export function MapLayerForm({ layer, onDeleted, ...form }: Props) {
  const [type, setType] = useState(layer?.type ?? "style")
  const [name, setName] = useState(layer?.name ?? "")
  const [url, setUrl] = useState(layer?.url ?? "")
  const [attribution, setAttribution] = useState(layer?.attribution ?? "")
  const [minZoom, setMinZoom] = useState(String(layer?.minZoom ?? 0))
  const [maxZoom, setMaxZoom] = useState(String(layer?.maxZoom ?? 19))
  const [deleting, setDeleting] = useState(false)
  const here = useMounted()

  async function remove(id: string) {
    await deleteMapLayer(id)
    form.onStored()
    if (here.current) onDeleted()
  }

  return (
    <>
      <MapForm
        saveLabel="Save layer"
        store={() =>
          storeMapLayer(layer?.id ?? null, {
            type,
            name,
            url,
            attribution,
            minZoom: type === "style" ? 0 : Number(minZoom),
            maxZoom: type === "style" ? 24 : Number(maxZoom)
          })
        }
        extra={
          layer && (
            <Button variant="danger" onClick={() => setDeleting(true)}>
              Delete
            </Button>
          )
        }
        {...form}
      >
        <MapFormSection label="Source">
          <div className="map-form-pair">
            <TextField
              label="Name"
              value={name}
              maxLength={60}
              autoFocus
              required
              onChange={(event) => setName(event.target.value)}
            />
            <div className="field wide">
              <span id="map-layer-type" className="field-label">
                Layer type
              </span>
              <ChipGroup
                className="on-card map-layer-types"
                labelledBy="map-layer-type"
                options={TYPES}
                value={type}
                onPick={setType}
              />
            </div>
          </div>
          <div className="map-form-pair">
            <div className="wide">
              <TextField
                label={type === "style" ? "Style URL" : "Tile URL"}
                value={url}
                maxLength={2000}
                required
                inputMode="url"
                autoCapitalize="none"
                spellCheck={false}
                placeholder={
                  type === "style"
                    ? "https://tiles.openfreemap.org/styles/liberty"
                    : "https://tiles.example.org/{z}/{x}/{y}.png"
                }
                hint={
                  type === "style"
                    ? "A MapLibre style JSON. It shows the same in dark mode."
                    : "Raster tiles of 256 px, as PNG, JPEG or WebP."
                }
                onChange={(event) => setUrl(event.target.value)}
              />
            </div>
            <TextField
              label="Attribution"
              value={attribution}
              maxLength={300}
              required={type === "raster"}
              placeholder={type === "raster" ? "© OpenStreetMap contributors" : undefined}
              hint={
                type === "style"
                  ? "Optional. Without it, the map shows the credits its style names."
                  : "The credits the map's licence asks for, shown under the map."
              }
              onChange={(event) => setAttribution(event.target.value)}
            />
          </div>
        </MapFormSection>
        {type === "raster" && (
          <MapFormSection label="Coverage">
            <div className="map-form-zooms">
              <TextField
                label="Min zoom"
                type="number"
                value={minZoom}
                min={0}
                max={24}
                required
                onChange={(event) => setMinZoom(event.target.value)}
              />
              <TextField
                label="Max zoom"
                type="number"
                value={maxZoom}
                min={minZoom}
                max={24}
                required
                onChange={(event) => setMaxZoom(event.target.value)}
              />
            </div>
            <span className="field-hint">
              The zoom levels the provider has tiles for. Further out the map stays empty, further in its last tiles are
              enlarged.
            </span>
          </MapFormSection>
        )}
      </MapForm>
      {deleting && layer && (
        <ConfirmDialog
          title={`Delete ${layer.name}?`}
          confirm="Delete"
          busy="Deleting…"
          danger
          onConfirm={() => remove(layer.id)}
          problem={() => "Deleting didn't work. Try again."}
          onClose={() => setDeleting(false)}
        >
          <p className="card-text">Nobody on this server can pick it any more once their page loads again.</p>
        </ConfirmDialog>
      )}
    </>
  )
}
