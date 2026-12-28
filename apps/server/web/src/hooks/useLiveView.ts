/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { useEffect, useRef, useState } from "react"
import { readLiveBlocks } from "../api/devices.ts"
import { fromBase64 } from "../history/bytes.ts"
import { openBlock, type Point } from "../history/points.ts"
import { usePageVisible } from "./usePageVisible.ts"
import { LIVE_LABEL, type LiveLink, liveKeyOf } from "../live/liveLink.ts"

const POLL_MS = 30_000

export type LiveView = {
  points: Point[]
  endsAt: string | null
  /** Blocks that didn't open under the link's key, so the page doesn't show a gap as standing still. */
  unreadable: number
  ended: boolean
  /** The last read failed; the points shown so far stay until the link's end. */
  failed: boolean
  /** When the page last asked, so "updated … ago" moves on while nothing new comes. */
  checkedAt: number | null
}

const START: LiveView = { points: [], endsAt: null, unreadable: 0, ended: false, failed: false, checkedAt: null }

/**
 * Hides the points once the link's planned end has passed, for a viewer whose reads fail or hang then. One that works
 * asks the server instead, whose clock counts.
 */
export const hideAfterEnd = (shown: LiveView, now: number): LiveView =>
  shown.endsAt !== null && Date.parse(shown.endsAt) <= now ? { ...START, ended: true } : shown

/**
 * Reads the link's blocks every 30 s while the page shows, each block once, and keeps their points in memory only.
 * The page mounts once per link, so what it has read outlives a hidden tab but never a link.
 */
export function useLiveView(link: LiveLink): LiveView {
  const [view, setView] = useState(START)
  const visible = usePageVisible()
  const read = useRef({ after: 0, points: [] as Point[], unreadable: 0 })

  useEffect(() => {
    if (!visible) return
    const aborted = new AbortController()
    const key = liveKeyOf(link.key)
    let reading = false

    async function poll() {
      // A slow read still running would take the same blocks again.
      if (reading) return setView((shown) => hideAfterEnd(shown, Date.now()))
      reading = true
      try {
        // Kept once every page is in, so the map fits the whole track and a read cut off leaves nothing half done.
        let { after, points, unreadable } = read.current
        let endsAt: string | null = null
        for (let more = true; more;) {
          const answer = await readLiveBlocks(link.id, after, aborted.signal)
          if (aborted.signal.aborted) return
          if (!answer) {
            setView({ ...START, ended: true })
            clearInterval(timer)
            return
          }
          const opened: Point[] = []
          for (const { number, block } of answer.blocks) {
            try {
              opened.push(...(await openBlock(await key, fromBase64(block), LIVE_LABEL)))
            } catch {
              unreadable += 1
            }
            after = number
          }
          if (opened.length) points = points.concat(opened)
          endsAt = answer.endsAt
          more = answer.more
        }
        if (aborted.signal.aborted) return
        read.current = { after, points, unreadable }
        setView({ points, endsAt, unreadable, ended: false, failed: false, checkedAt: Date.now() })
      } catch {
        if (aborted.signal.aborted) return
        const now = Date.now()
        setView((shown) => hideAfterEnd({ ...shown, failed: true, checkedAt: now }, now))
      } finally {
        reading = false
      }
    }

    const timer = setInterval(poll, POLL_MS)
    void poll()
    return () => {
      aborted.abort()
      clearInterval(timer)
    }
  }, [link, visible])

  return view
}
