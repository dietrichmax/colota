/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import { CommonActions, type NavigationState } from "@react-navigation/native"
import type { RootStackRoute } from "../types/navigation"

/** Keeps the first Dashboard and at most one other tab. navigate() adds a copy of a tab that is already open. */
export function switchTab(route: RootStackRoute) {
  return (state: NavigationState) => {
    const dashboard = state.routes.find((r) => r.name === "Dashboard") ?? { name: "Dashboard" }
    const routes = route === "Dashboard" ? [dashboard] : [dashboard, { name: route }]
    return CommonActions.reset({ ...state, routes, index: routes.length - 1 } as NavigationState)
  }
}
