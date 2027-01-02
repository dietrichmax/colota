/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { useCallback, useMemo, useState } from "react"
import { useFocusEffect } from "@react-navigation/native"
import ColotaServerService, { type StoredMapLayers } from "../services/ColotaServerService"
import { failure } from "../utils/failure"
import { logger } from "../utils/logger"
import { layersOf, type MapLayer } from "../utils/mapLayers"

const READ_GAP_MS = 60_000
let lastRead = -Infinity

/** `picked` is null for the basemap, also once an admin removed the picked layer. */
export type MapLayers = { layers: MapLayer[]; picked: MapLayer | null; pick: (layer: MapLayer | null) => void }

/**
 * The paired Colota Server's map layers and the one this phone shows, none without a pairing. Each focus shows the
 * layers read last and asks the server again, at most once a minute. Null until the first read, so a map doesn't load
 * the basemap before a picked layer.
 */
export function useMapLayers(): MapLayers | null {
  const [stored, setStored] = useState<StoredMapLayers | null>()

  useFocusEffect(
    useCallback(() => {
      let current = true
      const read = async () => {
        try {
          const kept = await ColotaServerService.getMapLayers()
          if (current) setStored(kept)
          if (!kept || (kept.layers !== null && Date.now() - lastRead < READ_GAP_MS)) return
          lastRead = Date.now()
          const fresh = await ColotaServerService.refreshMapLayers()
          if (current) setStored(fresh)
        } catch (err) {
          logger.warn("[useMapLayers] Failed to read the map layers:", failure(err))
          if (current) setStored((shown) => shown ?? null)
        }
      }
      read()
      return () => {
        current = false
      }
    }, [])
  )

  const pick = useCallback((layer: MapLayer | null) => {
    ColotaServerService.pickMapLayer(layer?.id ?? null)
      .then(setStored)
      .catch((err) => logger.warn("[useMapLayers] Failed to keep the picked map layer:", failure(err)))
  }, [])

  const text = stored?.layers ?? null
  const layers = useMemo(() => layersOf(text), [text])
  const pickedId = stored?.picked
  return useMemo(
    () => (stored === undefined ? null : { layers, picked: layers.find(({ id }) => id === pickedId) ?? null, pick }),
    [stored, layers, pickedId, pick]
  )
}
