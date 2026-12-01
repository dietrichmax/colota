import { CommonActions, StackActions, StackRouter, type NavigationState } from "@react-navigation/native"
import { switchTab } from "../tabNavigation"
import type { RootStackRoute } from "../../types/navigation"

const options = {
  routeNames: ["Dashboard", "Location History", "Geofences", "Settings", "Location Summary", "Setup Import"],
  routeParamList: {},
  routeGetIdList: {}
}
const router = StackRouter({ initialRouteName: "Dashboard" })

function apply(state: any, action: any) {
  return router.getRehydratedState(router.getStateForAction(state, action, options)!, options)
}
const tap = (state: any, route: RootStackRoute) => apply(state, switchTab(route)(state as NavigationState))
const open = (...names: string[]) =>
  names.reduce((state, name) => apply(state, StackActions.push(name)), router.getInitialState(options) as any)
const names = (state: any) => state.routes.map((r: any) => r.name)

describe("switchTab", () => {
  it("leaves only the first Dashboard after many round trips, so no map is left behind", () => {
    const start = open()
    let state = start
    for (let i = 0; i < 10; i++) {
      state = tap(state, "Location History")
      expect(names(state)).toEqual(["Dashboard", "Location History"])
      state = tap(state, "Dashboard")
    }

    expect(state.routes).toEqual(start.routes)
  })

  it("keeps at most one tab above Dashboard, and Back returns to Dashboard", () => {
    const start = open()
    let state = start
    for (const route of ["Location History", "Geofences", "Settings", "Location History"] as const) {
      state = tap(state, route)
      expect(names(state)).toEqual(["Dashboard", route])
      expect(state.index).toBe(1)
      expect(state.routes[0].key).toBe(start.routes[0].key)
    }

    expect(apply(state, CommonActions.goBack()).routes).toEqual(start.routes)
  })

  it("closes a History day opened from Summary", () => {
    const state = open("Location History", "Location Summary", "Location History")

    expect(names(tap(state, "Geofences"))).toEqual(["Dashboard", "Geofences"])
  })

  it("puts Dashboard first when a setup link started the app", () => {
    const linked = router.getRehydratedState({ routes: [{ name: "Setup Import" }] }, options)
    const state = apply(linked, StackActions.push("Dashboard"))

    expect(names(tap(state, "Settings"))).toEqual(["Dashboard", "Settings"])
    expect(names(tap(linked, "Settings"))).toEqual(["Dashboard", "Settings"])
  })
})
