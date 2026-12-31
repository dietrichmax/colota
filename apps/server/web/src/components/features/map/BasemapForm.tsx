/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { useState } from "react"
import { type Basemap, storeBasemap } from "../../../api/map.ts"
import { Rows } from "../../ui/Rows.tsx"
import { Switch } from "../../ui/Switch.tsx"
import { TextField } from "../../ui/TextField.tsx"
import { MapForm, type MapFormProps, MapFormSection } from "./MapForm.tsx"

/** The basemap: its style for light and dark mode, the credits it needs and whether maps.mxd.codes may add elevation data. */
export function BasemapForm({ map, ...form }: MapFormProps & { map: Basemap | null }) {
  const [style, setStyle] = useState(map?.style ?? "")
  const [dark, setDark] = useState(map?.dark ?? "")
  const [attribution, setAttribution] = useState(map?.attribution ?? "")
  const [elevation, setElevation] = useState(map?.elevation ?? false)

  return (
    <MapForm
      saveLabel="Save"
      store={() => storeBasemap({ style: style.trim(), dark: dark.trim(), attribution, elevation })}
      {...form}
    >
      <MapFormSection label="Source">
        <div className="map-form-pair">
          <TextField
            label="Style URL"
            type="url"
            value={style}
            maxLength={2000}
            autoFocus
            required={dark.trim() !== ""}
            hint="A MapLibre style JSON. Leave it empty for maps.mxd.codes."
            onChange={(event) => setStyle(event.target.value)}
          />
          <TextField
            label="Style for dark mode"
            type="url"
            value={dark}
            maxLength={2000}
            hint="Optional. Without it, dark mode shows the same style."
            onChange={(event) => setDark(event.target.value)}
          />
        </div>
        <TextField
          label="Attribution"
          value={attribution}
          maxLength={300}
          hint="Optional. Without it, the map shows the credits its style names."
          onChange={(event) => setAttribution(event.target.value)}
        />
      </MapFormSection>
      {/* maps.mxd.codes as the basemap has them anyway. */}
      {style.trim() !== "" && (
        <Rows label="Terrain" titled>
          <Switch
            label="Hillshade and 3D terrain"
            hint="Everyone can then switch them on with the layers button. The elevation data loads from maps.mxd.codes."
            checked={elevation}
            onChange={(event) => setElevation(event.target.checked)}
          />
        </Rows>
      )}
    </MapForm>
  )
}
