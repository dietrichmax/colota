/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import type { ReactNode } from "react"
import { IconButton } from "../../ui/IconButton.tsx"
import { ChevronLeftIcon } from "../../ui/icons.tsx"
import "./SettingsHead.css"

const TITLE_ID = "settings-section-title"

/** After what had the focus is gone, once the page that follows it shows. */
export const focusTitle = () => requestAnimationFrame(() => document.getElementById(TITLE_ID)?.focus())

type Head = {
  /** What can be done on this page, as a `plain` button. */
  action?: ReactNode
  /** The page's title in place of its section's. */
  title?: string
  /** The page it was opened from. */
  back?: { label: string; onClick: () => void }
}

/** Draws the title row; a section calls it, since only the section knows what can be done in it. */
export type SectionHead = (head?: Head) => ReactNode

export function SettingsHead({ title, action, back }: Head) {
  return (
    <div className="settings-head">
      {back && (
        <IconButton label={`Back to ${back.label}`} onClick={back.onClick}>
          <ChevronLeftIcon size={24} />
        </IconButton>
      )}
      <h1 id={TITLE_ID} tabIndex={-1}>
        {title}
      </h1>
      {action}
    </div>
  )
}
