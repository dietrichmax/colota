/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { type RefObject, useEffect, useState } from "react"
import { IconButton } from "../../ui/IconButton.tsx"
import { ExitFullScreenIcon, FullScreenIcon } from "../../ui/icons.tsx"

type Props = { target: RefObject<HTMLElement | null>; onChange: () => void }

/** Shows `target` on the whole screen; Esc leaves it. Hidden where the browser can't, as on an iPhone. */
export function FullScreenButton({ target, onChange }: Props) {
  const [full, setFull] = useState(false)

  useEffect(() => {
    const changed = () => {
      setFull(document.fullscreenElement === target.current)
      onChange()
    }
    document.addEventListener("fullscreenchange", changed)
    return () => document.removeEventListener("fullscreenchange", changed)
  }, [target, onChange])

  if (!document.fullscreenEnabled) return null
  return (
    <IconButton
      label={full ? "Exit full screen" : "Full screen"}
      onClick={() => (full ? document.exitFullscreen() : target.current?.requestFullscreen())?.catch(() => {})}
    >
      {full ? <ExitFullScreenIcon /> : <FullScreenIcon />}
    </IconButton>
  )
}
