/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { HTMLAttributes, ReactNode } from "react"
import { CloseIcon } from "../../ui/icons.tsx"
import { IconButton } from "../../ui/IconButton.tsx"
import "./MapCard.css"

type Props = Omit<HTMLAttributes<HTMLDivElement>, "className" | "onKeyDown"> & {
  /** Lets go of the pick, from the close glyph or Escape. */
  onClose: () => void
  /** The buttons on a row of their own under the text. */
  actions?: ReactNode
}

/** A card over a map's top left corner that names what is picked on it, with a close glyph in its corner. */
export function MapCard({ onClose, actions, children, ...props }: Props) {
  return (
    <div
      className="map-card floating"
      onKeyDown={(event) => {
        if (event.key === "Escape") onClose()
      }}
      {...props}
    >
      {children}
      <IconButton label="Close" onClick={onClose}>
        <CloseIcon />
      </IconButton>
      {actions && <div className="map-card-actions">{actions}</div>}
    </div>
  )
}
