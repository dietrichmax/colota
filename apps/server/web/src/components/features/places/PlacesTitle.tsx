/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { type ReactNode, useState } from "react"
import { useMediaQuery } from "../../../hooks/useMediaQuery.ts"
import { IconButton } from "../../ui/IconButton.tsx"
import { CloseIcon, SearchIcon } from "../../ui/icons.tsx"
import { PageHeading } from "../../ui/PageHeading.tsx"
import { countText } from "./placeText.ts"

type SearchProps = { query: string; onQuery: (query: string) => void; autoFocus?: boolean }

export function PlaceSearch({ query, onQuery, autoFocus }: SearchProps) {
  return (
    <input
      className="field-input"
      type="search"
      aria-label="Search places"
      placeholder="Search places"
      value={query}
      autoComplete="off"
      autoFocus={autoFocus}
      onChange={(event) => onQuery(event.target.value)}
    />
  )
}

type Props = {
  /** How many places the user named, 0 while they load. */
  count: number
  visitsNote: string | null
  accountMenu: ReactNode
  query: string
  onQuery: (query: string) => void
  /** The search over a phone's map opened or closed. */
  onSearching: (searching: boolean) => void
}

/** The head of Places, which on a phone gives its line to the search. */
export function PlacesTitle({ count, visitsNote, accountMenu, query, onQuery, onSearching }: Props) {
  const phone = useMediaQuery("(max-width: 700px)")
  const [searching, setSearching] = useState(false)

  function search(open: boolean) {
    setSearching(open)
    onSearching(open)
    if (open) return
    onQuery("")
    requestAnimationFrame(() => document.getElementById("open-search")?.focus())
  }

  if (phone && searching)
    return (
      <div
        className="places-title places-search"
        role="search"
        onKeyDown={(event) => event.key === "Escape" && search(false)}
      >
        <SearchIcon />
        <PlaceSearch query={query} onQuery={onQuery} autoFocus />
        <IconButton label="Close search" onClick={() => search(false)}>
          <CloseIcon />
        </IconButton>
      </div>
    )
  return (
    <div className="places-title">
      {phone && count > 0 ? (
        <>
          <PageHeading title={countText(count)} />
          <IconButton id="open-search" label="Search places" onClick={() => search(true)}>
            <SearchIcon />
          </IconButton>
        </>
      ) : (
        <PageHeading
          title="Places"
          subtitle={count ? [`${countText(count)} you named`, visitsNote].filter(Boolean).join(" · ") : undefined}
        />
      )}
      {accountMenu}
    </div>
  )
}
