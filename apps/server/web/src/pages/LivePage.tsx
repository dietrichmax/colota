/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { lazy, Suspense, useMemo, useState } from "react"
import { ErrorBoundary } from "../components/ui/ErrorBoundary.tsx"
import { Header } from "../components/ui/Header.tsx"
import { PageHeading } from "../components/ui/PageHeading.tsx"
import type { Point } from "../history/points.ts"
import { type Entry, trackPoint } from "../history/timeline.ts"
import { type LiveLink, liveLinkFrom } from "../live/liveLink.ts"
import { untilText, updatedText } from "../live/liveText.ts"
import { type LiveView, useLiveView } from "../hooks/useLiveView.ts"
import "../components/features/history/SelectedEntry.css"
import "./DayPage.css"
import "./LivePage.css"

const DayMap = lazy(() => import("../components/features/map/DayMap.tsx").then(({ DayMap }) => ({ default: DayMap })))

const NOTHING_SELECTED: number[] = []
const ignore = () => {}

/** The shared points as one track, in time order. */
function trackOf(points: Point[]): Entry[] {
  if (points.length < 2) return []
  const locations = points.map(trackPoint)
  const trip = {
    index: 0,
    locations,
    startTime: points[0].at,
    endTime: points.at(-1)!.at,
    distance: 0,
    locationCount: locations.length,
    startIndex: 0
  }
  return [{ kind: "trip", trip }]
}

/** The page a live link opens: anyone with the link sees the phone's points, without an account. */
export function LivePage({ hash }: { hash: string }) {
  const [link] = useState(() => liveLinkFrom(hash))
  if (!link) return <Message title="This link is incomplete" text="Copy the whole link again, or ask for a new one." />
  return <LiveMap link={link} />
}

function LiveMap({ link }: { link: LiveLink }) {
  const view = useLiveView(link)
  const points = useMemo(() => view.points.toSorted((a, b) => a.at - b.at), [view.points])
  const entries = useMemo(() => trackOf(points), [points])
  if (view.ended) return <Message title="This live link has ended" text="Ask whoever shared it for a new link." />
  const last = points.at(-1)
  const card = <LiveCard view={view} lastAt={last?.at ?? null} />
  return (
    <main className="live">
      <ErrorBoundary
        fallback={
          <div className="day-map day-map-failed" role="alert">
            The map couldn't load. Reload the page to try again.
            {card}
          </div>
        }
      >
        <Suspense fallback={<div className="day-map">{card}</div>}>
          <DayMap
            entries={entries}
            selected={NOTHING_SELECTED}
            oneColor
            fitOnce
            position={last ? [last.lon / 1e7, last.lat / 1e7] : null}
            label="Map of the shared location"
            onSelect={ignore}
          >
            {card}
          </DayMap>
        </Suspense>
      </ErrorBoundary>
    </main>
  )
}

function LiveCard({ view, lastAt }: { view: LiveView; lastAt: number | null }) {
  const now = view.checkedAt ?? Date.now()
  return (
    <div className="selected-entry floating live-card">
      <span className="selected-entry-title">Live location</span>
      <span className="selected-entry-sub">{view.checkedAt === null ? "Loading…" : updatedText(lastAt, now)}</span>
      {view.endsAt && <span className="selected-entry-sub">{untilText(view.endsAt, now)}</span>}
      {view.unreadable > 0 && <span className="live-card-problem">Some updates couldn't be read.</span>}
      {view.failed && <span className="live-card-problem">The last refresh failed. Trying again.</span>}
    </div>
  )
}

function Message({ title, text }: { title: string; text: string }) {
  return (
    <div className="page narrow">
      <Header />
      <main className="content">
        <PageHeading title={title} subtitle={text} />
      </main>
    </div>
  )
}
