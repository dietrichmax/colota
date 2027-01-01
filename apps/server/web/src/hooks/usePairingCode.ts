/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { useCallback, useEffect, useRef, useState } from "react"
import { cancelPairing, createPairing, listDevices } from "../api/devices.ts"
import { onlyThisComputer, pairingLink } from "../utils/pairingLink.ts"
import { refusedMessage } from "../utils/refusedMessage.ts"
import type { Waiting } from "./useNewPhone.ts"

type State = { kind: "making" } | { kind: "code"; link: string; waiting: Waiting } | { kind: "failed"; message: string }

const CREATING = "Creating the code"

/** A pairing code, made once the page shows and again by `create`. None while a phone can't connect. */
export function usePairingCode() {
  const local = onlyThisComputer(location.hostname)
  // One code only, also when React runs the effect twice in development.
  const started = useRef(false)
  const [state, setState] = useState<State>({ kind: "making" })

  const create = useCallback(async () => {
    setState({ kind: "making" })
    // Listed before the code exists, so no phone can pair in between and count as known.
    const known = await listDevices().catch(() => null)
    if (!known) return setState({ kind: "failed", message: refusedMessage({ kind: "failed" }, CREATING) })
    const result = await createPairing()
    if (result.kind !== "ok") return setState({ kind: "failed", message: refusedMessage(result, CREATING) })
    const waiting = { known: new Set(known.map((device) => device.id)), until: result.until }
    setState({ kind: "code", link: pairingLink(location.origin, result.code), waiting })
  }, [])

  useEffect(() => {
    if (local || started.current) return
    started.current = true
    void create()
  }, [local, create])

  // Ends a code that was on screen once the page is left, so nobody who saw it can pair.
  useEffect(() => {
    if (!local) return () => void cancelPairing()
  }, [local])

  return { state, create }
}
