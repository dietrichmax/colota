/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { useRef, useState } from "react"
import type { ImmichKey } from "../../../api/immich.ts"
import { usePhotoImage } from "../../../hooks/usePhotoImage.ts"
import { useSeen } from "../../../hooks/useSeen.ts"
import { Button } from "../../ui/Button.tsx"
import "./Thumbnail.css"

type Props = {
  id: string
  /** Its place in the list, from 1. */
  number: number
  source: ImmichKey
  /** Takes the photo out of the list, false when that failed. */
  onShow: () => Promise<boolean>
}

/** A hidden photo in the list of them, with a button to show it again. */
export function HiddenPhoto({ id, number, source, onShow }: Props) {
  const ref = useRef<HTMLLIElement>(null)
  const seen = useSeen(ref)
  const { image } = usePhotoImage(source, seen ? id : null, "thumbnail")
  const [busy, setBusy] = useState(false)

  async function show() {
    if (busy) return
    setBusy(true)
    const here = ref.current!
    const next = here.nextElementSibling ?? here.previousElementSibling
    const shown = await onShow()
    setBusy(false)
    // The button goes with its photo, so the focus moves on, unless the user has moved it already.
    const focused = document.activeElement
    if (shown && (focused === document.body || here.contains(focused))) next?.querySelector("button")?.focus()
  }

  return (
    <li ref={ref}>
      <div className="thumbnail">{image && <img src={image} alt="" />}</div>
      <Button variant="plain" aria-label={`Show again, photo ${number}`} aria-disabled={busy} onClick={show}>
        Show again
      </Button>
    </li>
  )
}
