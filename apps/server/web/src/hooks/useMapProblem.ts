/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { Map as MapLibre, StyleSpecification } from "maplibre-gl"
import { type RefObject, useCallback, useEffect, useRef, useState } from "react"
import { type MapProblem, watchStyle } from "../components/features/map/watchStyle.ts"

/** Whether the map given to `watch` lacks its style, and a way to load it again. */
export function useMapProblem(map: RefObject<MapLibre | null>) {
  const [problem, setProblem] = useState<MapProblem>(null)
  const retried = useRef(false)
  const watch = useCallback((created: MapLibre) => watchStyle(created, setProblem), [])

  useEffect(() => {
    if (problem || !retried.current) return
    retried.current = false
    if (document.activeElement !== document.body) return
    // The button went with the message. A map that only shows is an image, so its box takes the focus.
    const canvas = map.current!.getCanvas()
    ;(canvas.tabIndex < 0 ? map.current!.getContainer() : canvas).focus()
  }, [problem])

  function retry(style: string | StyleSpecification) {
    retried.current = true
    map.current!.setStyle(style, { diff: false })
  }

  return { problem, watch, retry }
}
