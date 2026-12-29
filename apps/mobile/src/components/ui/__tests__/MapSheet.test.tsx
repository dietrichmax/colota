import React from "react"
import { Animated, PanResponder, StyleSheet, Text, type PanResponderCallbacks } from "react-native"
import { act, fireEvent, render } from "@testing-library/react-native"
import { MapSheet } from "../MapSheet"
import { sheetHeights, type SheetPosition } from "../../../hooks/useMapSheet"

jest.mock("../../../hooks/useTheme", () => ({
  useTheme: () => ({ colors: require("@colota/shared").lightColors })
}))

const heights = sheetHeights(600, 90)

type Props = { position?: SheetPosition; onMove?: any; onHeaderHeight?: any }

const element = ({ position = "half", onMove = jest.fn(), onHeaderHeight = jest.fn() }: Props) => (
  <MapSheet
    sheet={{
      position,
      heights,
      setPosition: jest.fn(),
      move: onMove,
      setHeader: onHeaderHeight,
      ready: true,
      setRoom: jest.fn(),
      covered: 0
    }}
    header={<Text>39.7 km in 4 trips</Text>}
    reveal={null}
  >
    <Text>Trip 1</Text>
  </MapSheet>
)

// jest has no touch system, so the tests call the pan handlers' callbacks directly.
let pans: PanResponderCallbacks[]
const event = (timestamp: number) => ({ nativeEvent: { timestamp } }) as any
const gesture = (dy: number, vy = 0, dx = 0) => ({ dx, dy, vy }) as any

const drag = (pan: PanResponderCallbacks, dy: number, { vy = 0, restMs = 0 } = {}) =>
  act(() => {
    pan.onPanResponderGrant!(event(0), gesture(0))
    pan.onPanResponderMove!(event(100), gesture(dy, vy))
    pan.onPanResponderRelease!(event(100 + restMs), gesture(dy, vy))
  })

beforeEach(() => {
  pans = []
  const create = PanResponder.create
  jest.spyOn(PanResponder, "create").mockImplementation((config) => {
    pans.push(config)
    return create(config)
  })
  // Animations finish at once.
  jest
    .spyOn(Animated, "timing")
    .mockImplementation((value: any, { toValue }: any) => ({ start: () => value.setValue(toValue) }) as any)
})
afterEach(() => jest.restoreAllMocks())

const lowered = (sheet: { props: any }) => StyleSheet.flatten(sheet.props.style).transform[0].translateY

describe("MapSheet", () => {
  it("moves to the height of its position", () => {
    const { getByTestId, rerender } = render(element({}))
    expect(lowered(getByTestId("map-sheet"))).toBe(600 - heights.half)

    rerender(element({ position: "down" }))
    expect(lowered(getByTestId("map-sheet"))).toBe(600 - heights.down)
  })

  it.each([
    ["down", "Show the list", "half"],
    ["half", "Show the whole list", "up"],
    ["up", "Show the map", "down"]
  ] as const)("labels the handle for %s and moves on press", (position, label, next) => {
    const onMove = jest.fn()
    const { getByLabelText } = render(element({ position, onMove }))

    fireEvent.press(getByLabelText(label))

    expect(onMove).toHaveBeenCalledWith(next)
  })

  it("snaps back after a short drag and moves on after a long one", () => {
    const onMove = jest.fn()
    const { getByTestId } = render(element({ onMove }))

    drag(pans[0], 40)
    expect(onMove).not.toHaveBeenCalled()
    expect(lowered(getByTestId("map-sheet"))).toBe(600 - heights.half)

    drag(pans[0], 220)
    expect(onMove).toHaveBeenCalledWith("down")
  })

  it("follows a short flick", () => {
    const onMove = jest.fn()
    render(element({ onMove }))

    drag(pans[0], -20, { vy: -1 })

    expect(onMove).toHaveBeenCalledWith("up")
  })

  it("ignores a flick when the finger rested before release", () => {
    const onMove = jest.fn()
    render(element({ onMove }))

    drag(pans[0], -20, { vy: -1, restMs: 200 })

    expect(onMove).not.toHaveBeenCalled()
  })

  it("can't be dragged past the top or below its header", () => {
    const { getByTestId } = render(element({}))
    const [header] = pans

    act(() => {
      header.onPanResponderGrant!(event(0), gesture(0))
      header.onPanResponderMove!(event(10), gesture(-900))
    })
    expect(lowered(getByTestId("map-sheet"))).toBe(0)
    act(() => header.onPanResponderMove!(event(20), gesture(900)))
    expect(lowered(getByTestId("map-sheet"))).toBe(600 - heights.down)
  })

  it("doesn't take over taps or horizontal swipes", () => {
    render(element({}))
    const takes = (dy: number, dx = 0) => pans[0].onMoveShouldSetPanResponderCapture!(event(0), gesture(dy, 0, dx))

    expect(takes(4)).toBe(false)
    expect(takes(20, 40)).toBe(false)
    expect(takes(20)).toBe(true)
  })

  it("scrolls the list only when up, otherwise a drag moves the sheet", () => {
    const { getByTestId, rerender } = render(element({}))
    const takes = (dy: number) => pans[1].onMoveShouldSetPanResponderCapture!(event(0), gesture(dy))

    expect(getByTestId("sheet-list").props.scrollEnabled).toBe(false)
    expect(takes(-20)).toBe(true)

    rerender(element({ position: "up" }))
    expect(getByTestId("sheet-list").props.scrollEnabled).toBe(true)
    expect(takes(-20)).toBe(false)
    expect(takes(20)).toBe(true)

    fireEvent.scroll(getByTestId("sheet-list"), { nativeEvent: { contentOffset: { y: 80 } } })
    expect(takes(20)).toBe(false)
  })

  it("goes to half when Android's ScrollView takes over a pull down", () => {
    const onMove = jest.fn()
    const { rerender } = render(element({ position: "up", onMove }))
    const taken = () =>
      act(() => {
        pans[1].onPanResponderGrant!(event(0), gesture(0))
        pans[1].onPanResponderTerminate!(event(10), gesture(4))
      })

    taken()
    expect(onMove).toHaveBeenCalledWith("half")

    onMove.mockClear()
    rerender(element({ position: "half", onMove }))
    taken()
    expect(onMove).not.toHaveBeenCalled()
  })

  it("reports the header's height", () => {
    const onHeaderHeight = jest.fn()
    const { getByTestId } = render(element({ onHeaderHeight }))

    getByTestId("sheet-header").props.onLayout({ nativeEvent: { layout: { height: 92 } } })

    expect(onHeaderHeight).toHaveBeenCalledWith(92)
  })
})
