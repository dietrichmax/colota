/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { ReactNode, Ref } from "react"
import { IconButton } from "./IconButton.tsx"
import { ChevronLeftIcon } from "./icons.tsx"
import "./PanelHead.css"

type Props = {
  /** The page it was opened from. */
  back: string
  onBack: () => void
  title: string
  ref: Ref<HTMLHeadingElement>
  /** The glyph buttons at its end. */
  children: ReactNode
}

/** The head of one place or one trip. */
export function DetailHead({ back, onBack, title, ref, children }: Props) {
  return (
    <div className="panel-head detail-head">
      <IconButton label={`Back to ${back}`} onClick={onBack}>
        <ChevronLeftIcon size={24} />
      </IconButton>
      <h1 ref={ref} tabIndex={-1}>
        {title}
      </h1>
      <div className="panel-actions">{children}</div>
    </div>
  )
}
