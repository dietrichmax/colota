/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { useCallback, useEffect, useRef, useState } from "react"

export function useLoad<T>(read: () => Promise<T>) {
  const [data, setData] = useState<T>()
  const [failed, setFailed] = useState(false)
  const loads = useRef(0)

  const reload = useCallback(() => {
    const load = ++loads.current
    setFailed(false)
    read().then(
      (value) => load === loads.current && setData(value),
      () => load === loads.current && setFailed(true)
    )
  }, [read])

  useEffect(reload, [reload])
  return { data, failed, reload }
}

export type Load<T> = ReturnType<typeof useLoad<T>>

/** Reads again what was read before this part of the page opened, so it never opens on old data or an old error. */
export function useFresh({ data, failed, reload }: Load<unknown>) {
  const loadedBefore = useRef(data !== undefined || failed)
  useEffect(() => {
    if (loadedBefore.current) reload()
  }, [reload])
}
