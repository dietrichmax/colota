/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { useEffect, useState } from "react"
import { type ImmichKey, readPhoto } from "../api/immich.ts"

/**
 * A photo as an address for an `img`, null while it loads, and without an `id`. The picture is freed when the component
 * unmounts.
 */
export function usePhotoImage({ key, connection }: ImmichKey, id: string | null, size: "thumbnail" | "preview") {
  const [image, setImage] = useState<string | null>(null)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    if (!id) return
    const request = new AbortController()
    let url: string | undefined
    setImage(null)
    setFailed(false)
    readPhoto({ key, connection }, id, size, request.signal).then(
      (blob) => {
        if (request.signal.aborted) return
        url = URL.createObjectURL(blob)
        setImage(url)
      },
      () => !request.signal.aborted && setFailed(true)
    )
    return () => {
      request.abort()
      if (url) URL.revokeObjectURL(url)
    }
  }, [key, connection, id, size])
  return { image, failed }
}
