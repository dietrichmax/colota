import React from "react"
import { act, render } from "@testing-library/react-native"
import i18next from "i18next"

jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 })
}))

jest.mock("../../../hooks/useTheme", () => ({
  useTheme: () => ({ colors: require("@colota/shared").lightColors })
}))

import { StyleSheet, View } from "react-native"
import { lightColors } from "@colota/shared"
import { fontSizes, fonts } from "../../../styles/typography"
import { BottomTabBar, TAB_ROUTES } from "../BottomTabBar"

function renderBar(currentRoute: string | undefined) {
  return render(<BottomTabBar currentRoute={currentRoute} onNavigate={jest.fn()} />)
}

describe("BottomTabBar", () => {
  it("hides itself off the four tab routes, so a pushed screen is not framed as one", () => {
    expect(renderBar("Connection").toJSON()).toBeNull()
    expect(renderBar(undefined).toJSON()).toBeNull()
    expect(renderBar("Dashboard").toJSON()).not.toBeNull()
  })

  it("marks the current tab selected, which is the whole announcement for a screen reader", () => {
    // Without accessibilityRole tab and a selected state TalkBack reads four plain buttons and
    // never says which screen you are on.
    const { getByLabelText } = renderBar("Geofences")

    expect(getByLabelText("Geofences").props.accessibilityRole).toBe("tab")
    expect(getByLabelText("Geofences").props.accessibilityState.selected).toBe(true)
    expect(getByLabelText("Dashboard").props.accessibilityState.selected).toBe(false)
  })

  it("puts the current glyph on a pill, so the glyph keeps the set's stroke and the fill carries the state", () => {
    const { getByLabelText } = renderBar("Dashboard")
    const pillOf = (label: string) => StyleSheet.flatten(getByLabelText(label).findByType(View).props.style)

    expect(pillOf("Dashboard")).toEqual(
      expect.objectContaining({ width: 64, height: 32, backgroundColor: lightColors.primaryContainer })
    )
    expect(pillOf("Geofences").backgroundColor).toBeUndefined()
    expect(getByLabelText("Dashboard").findByProps({ color: lightColors.onPrimaryContainer }).props.strokeWidth).toBe(
      undefined
    )
  })

  it("sets the current label in ink at 600 and the rest in secondary ink at 400", () => {
    const { getByText } = renderBar("Settings")

    const current = StyleSheet.flatten(getByText("Settings").props.style)
    expect(current.color).toBe(lightColors.text)
    expect(current.fontFamily).toBe(fonts.semiBold.fontFamily)
    expect(current.fontSize).toBe(fontSizes.caption)
    const rest = StyleSheet.flatten(getByText("History").props.style)
    expect(rest.color).toBe(lightColors.textSecondary)
    expect(rest.fontFamily).toBe(fonts.regular.fontFamily)
  })

  it("lets a label wrap to two lines rather than truncate at a large font scale", () => {
    const { getByText } = renderBar("Dashboard")
    expect(getByText("Dashboard").props.numberOfLines).toBe(2)
  })

  it("exports the routes it covers, so App.tsx does not keep a second list", () => {
    expect(TAB_ROUTES).toEqual(new Set(["Dashboard", "Location History", "Geofences", "Settings"]))
  })

  it("draws the History tab with the app's own mark, the track between a disc and a ring", () => {
    const { getByLabelText } = renderBar("Dashboard")
    const { TrackMark } = require("../TrackMark")

    expect(getByLabelText("History").findByType(TrackMark)).toBeTruthy()
  })

  it("relabels the tabs when the language changes, because the list holds keys and not English", () => {
    i18next.addResourceBundle("xx", "translation", { "tab.history": "Verlauf" })
    const { getByText, getByLabelText } = renderBar("Dashboard")

    act(() => {
      i18next.changeLanguage("xx")
    })
    try {
      expect(getByText("Verlauf")).toBeTruthy()
      expect(getByLabelText("Verlauf")).toBeTruthy()
    } finally {
      act(() => {
        i18next.changeLanguage("en")
      })
      i18next.removeResourceBundle("xx", "translation")
    }
  })
})
