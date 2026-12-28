/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { type ReactNode, useState } from "react"
import { IconButton } from "../../ui/IconButton.tsx"
import { CloseIcon, SearchIcon } from "../../ui/icons.tsx"
import { countText } from "./placeText.ts"
import "../../ui/PanelHead.css"
import "./PlacesTitle.css"

type Props = {
  /** How many places the user named, 0 while they load. */
  count: number
  accountMenu: ReactNode
  query: string
  onQuery: (query: string) => void
  /** The search opened or closed. */
  onSearching: (searching: boolean) => void
  /** What a wide window shows under the title. */
  children?: ReactNode
}

/** The head of Places, which gives its line to the search. */
export function PlacesTitle({ count, accountMenu, query, onQuery, onSearching, children }: Props) {
  const [searching, setSearching] = useState(false)

  function search(open: boolean) {
    setSearching(open)
    onSearching(open)
    if (open) return
    onQuery("")
    requestAnimationFrame(() => document.getElementById("open-search")?.focus())
  }

  return (
    <div className="panel-head">
      {searching ? (
        <div className="places-search" role="search" onKeyDown={(event) => event.key === "Escape" && search(false)}>
          <SearchIcon />
          <input
            className="field-input"
            type="search"
            aria-label="Search places"
            placeholder="Search places"
            value={query}
            autoComplete="off"
            autoFocus
            onChange={(event) => onQuery(event.target.value)}
          />
          <IconButton label="Close search" onClick={() => search(false)}>
            <CloseIcon />
          </IconButton>
        </div>
      ) : (
        <>
          <h1>{count ? countText(count) : "Places"}</h1>
          <div className="panel-actions">
            {count > 0 && (
              <IconButton id="open-search" label="Search places" onClick={() => search(true)}>
                <SearchIcon />
              </IconButton>
            )}
            {accountMenu}
          </div>
        </>
      )}
      {children}
    </div>
  )
}
