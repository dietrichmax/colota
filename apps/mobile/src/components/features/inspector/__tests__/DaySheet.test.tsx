import React from "react"
import { ScrollView } from "react-native"
import { act, fireEvent, render } from "@testing-library/react-native"
import { sheetHeights, type SheetPosition } from "../../../../hooks/useMapSheet"
import type { Trip } from "../../../../types/global"
import { loadDisplayPreferences } from "../../../../utils/geo"
import type { TimelineEntry } from "../../../../utils/timeline"

jest.mock("../../../../services/NativeLocationService", () => ({
  __esModule: true,
  default: { getSetting: jest.fn((key: string) => Promise.resolve(key === "unitSystem" ? "metric" : "24h")) }
}))

jest.mock("../../../../hooks/useTheme", () => ({
  useTheme: () => ({ colors: require("@colota/shared").lightColors })
}))

import { DaySheet } from "../DaySheet"

beforeAll(() => loadDisplayPreferences())

const trip = (index: number): TimelineEntry => ({
  kind: "trip",
  trip: {
    index,
    distance: 1000,
    locations: [],
    startTime: index * 1000,
    endTime: index * 1000 + 600
  } as unknown as Trip
})

type Props = Partial<React.ComponentProps<typeof DaySheet>> & { position?: SheetPosition }

const element = ({ position = "half", ...props }: Props = {}) => (
  <DaySheet
    sheet={{
      position,
      setPosition: jest.fn(),
      move: jest.fn(),
      ready: true,
      setRoom: jest.fn(),
      heights: sheetHeights(600, 90),
      setHeader: jest.fn(),
      covered: 360
    }}
    date={new Date()}
    trips={2}
    distance={39_700}
    points={1736}
    onOpenPoints={jest.fn()}
    busy={false}
    entries={[trip(1), trip(2)]}
    openKey={null}
    onFocusTrip={jest.fn()}
    onPickStay={jest.fn()}
    onOpenTrip={jest.fn()}
    stayActions={() => ({})}
    selected={new Set()}
    onToggle={jest.fn()}
    onEnterSelection={jest.fn()}
    {...props}
  />
)

describe("DaySheet", () => {
  it("shows distance, trips and points, and opens the points page", () => {
    const onOpenPoints = jest.fn()
    const { getByTestId, getByText } = render(element({ onOpenPoints }))

    expect(getByTestId("day-summary").props.children).toBe("39.7 km in 2 trips")
    expect(getByText("1,736 points")).toBeTruthy()
    fireEvent.press(getByTestId("day-points"))
    expect(onOpenPoints).toHaveBeenCalled()
  })

  it("shows No trips on a day with only points", () => {
    const { getByTestId } = render(element({ entries: [], trips: 0, distance: 0 }))

    expect(getByTestId("day-summary").props.children).toBe("No trips")
  })

  it("shows the date only when the title doesn't have the date and weekday", () => {
    jest.useFakeTimers({ now: new Date(2026, 5, 15) })
    const { getByText, queryByText, rerender } = render(element({ date: new Date(2026, 5, 15) }))
    expect(getByText("Mon, Jun 15")).toBeTruthy()

    rerender(element({ date: new Date(2026, 5, 10) }))
    expect(queryByText("Wed, Jun 10")).toBeNull()

    rerender(element({ date: new Date(2025, 8, 3) }))
    expect(getByText("Wed, Sep 3, 2025")).toBeTruthy()
    jest.useRealTimers()
  })

  describe("in a list longer than the sheet", () => {
    const ROW = 69
    const entries = Array.from({ length: 30 }, (_, i) => trip(i + 1))

    const show = (scrolled: number) => {
      const screen = render(element({ entries, position: "up" }))
      const lay = (index: number, height: number) =>
        act(() => {
          let row = screen.getByTestId(`trip-row-${index}`)
          while (!row.props.onLayout) row = row.parent!
          row.props.onLayout({ nativeEvent: { layout: { y: (index - 1) * ROW, height } } })
        })
      entries.forEach((_, i) => lay(i + 1, ROW))
      fireEvent.scroll(screen.getByTestId("sheet-list"), { nativeEvent: { contentOffset: { y: scrolled } } })
      const scrollTo: jest.Mock = screen.UNSAFE_getByType(ScrollView).instance.scrollTo
      scrollTo.mockClear()
      return { screen, lay, scrollTo }
    }

    it("doesn't scroll when the opened row is visible at half height", () => {
      const { screen, lay, scrollTo } = show(900)

      screen.rerender(element({ entries, openKey: "trip-15" }))
      lay(15, ROW + 44)

      expect(scrollTo).not.toHaveBeenCalled()
    })

    it("scrolls until the opened row and its button are visible", () => {
      const { screen, lay, scrollTo } = show(900)
      const view = 360 - 90

      screen.rerender(element({ entries, openKey: "trip-20" }))
      lay(20, ROW + 44)

      expect(scrollTo).toHaveBeenLastCalledWith({ y: 20 * ROW + 44 - view, animated: true })
    })

    it("doesn't scroll when a long press starts a selection", () => {
      const { screen, scrollTo } = show(900)
      screen.rerender(element({ entries, openKey: "trip-15" }))

      screen.rerender(element({ entries, selected: new Set([16]) }))

      expect(scrollTo).not.toHaveBeenCalled()
    })

    it("scrolls to the top when lowered without an open row", () => {
      const { screen, scrollTo } = show(900)

      screen.rerender(element({ entries }))

      expect(scrollTo).toHaveBeenLastCalledWith({ y: 0, animated: true })
    })
  })

  it("disables the points link while trips are selected", () => {
    const onOpenPoints = jest.fn()
    const { getByTestId } = render(element({ selected: new Set([1]), onOpenPoints }))

    fireEvent.press(getByTestId("day-points"))

    expect(onOpenPoints).not.toHaveBeenCalled()
  })

  it("ignores presses while the next day loads", () => {
    const onFocusTrip = jest.fn()
    const onOpenPoints = jest.fn()
    const { getByTestId } = render(element({ busy: true, onFocusTrip, onOpenPoints }))

    fireEvent.press(getByTestId("trip-row-1"))
    fireEvent.press(getByTestId("day-points"))

    expect(onFocusTrip).not.toHaveBeenCalled()
    expect(onOpenPoints).not.toHaveBeenCalled()
  })
})
