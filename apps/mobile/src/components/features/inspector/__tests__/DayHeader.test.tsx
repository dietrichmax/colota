import React from "react"
import { render, fireEvent } from "@testing-library/react-native"
import { StyleSheet } from "react-native"
import { lightColors } from "@colota/shared"
import { size } from "../../../../constants"
import { DayHeader, dayDate, dayTitle } from "../DayHeader"

jest.mock("../../../../hooks/useTheme", () => ({
  useTheme: () => ({ colors: require("@colota/shared").lightColors })
}))

const now = new Date(2026, 8, 8, 14, 30)
const today = new Date(2026, 8, 8)
const yesterday = new Date(2026, 8, 7)
const thisYear = new Date(2026, 8, 3)
const lastYear = new Date(2025, 8, 3)

describe("dayTitle", () => {
  it.each([
    ["today reads Today", today, "Today"],
    ["yesterday reads Yesterday", yesterday, "Yesterday"],
    ["a day this year carries weekday and date, no year", thisYear, "Thu, Sep 3"],
    ["a day in another year trades the weekday for the year", lastYear, "Sep 3, 2025"]
  ])("%s", (_, date, expected) => {
    expect(dayTitle(date, now)).toBe(expected)
  })

  it("counts calendar days, so last night is Yesterday just after midnight", () => {
    expect(dayTitle(new Date(2026, 8, 7, 23, 59), new Date(2026, 8, 8, 0, 10))).toBe("Yesterday")
  })
})

it("returns the date for today too", () => {
  expect(dayDate(today, now)).toBe("Tue, Sep 8")
})

type Node = { props: { android_ripple?: unknown; disabled?: boolean }; parent: Node | null }

// The ripple lives on the composite Pressable, which the host view the label finds does not carry.
const pressableOf = (host: Node): Node => {
  let node: Node | null = host
  while (node && node.props.android_ripple === undefined && node.props.disabled === undefined) node = node.parent
  return node ?? host
}

const props = {
  date: new Date(2025, 8, 3),
  onPrevious: jest.fn(),
  onNext: jest.fn(),
  onOpenPicker: jest.fn(),
  nextDisabled: false
}

describe("DayHeader", () => {
  beforeEach(() => jest.clearAllMocks())

  it("has the full date in the title button's accessibility label", () => {
    const { getByTestId } = render(<DayHeader {...props} />)

    const title = getByTestId("day-title")
    expect(title.props.accessibilityRole).toBe("button")
    expect(title.props.accessibilityLabel).toBe("Change day, Wednesday, September 3, 2025")
    expect(title.props.accessibilityHint).toBe("Opens the calendar")
  })

  it("steps a day with each chevron and opens the picker from the title", () => {
    const { getByLabelText, getByTestId } = render(<DayHeader {...props} />)

    fireEvent.press(getByLabelText("Previous day"))
    fireEvent.press(getByLabelText("Next day"))
    fireEvent.press(getByTestId("day-title"))

    expect(props.onPrevious).toHaveBeenCalledTimes(1)
    expect(props.onNext).toHaveBeenCalledTimes(1)
    expect(props.onOpenPicker).toHaveBeenCalledTimes(1)
  })

  it("disables the next chevron on today, dims its glyph and drops the ripple, with Today as the second signal", () => {
    const { getByLabelText, getByTestId, getByText } = render(<DayHeader {...props} date={new Date()} nextDisabled />)

    const next = getByLabelText("Next day")
    fireEvent.press(next)
    expect(props.onNext).not.toHaveBeenCalled()
    expect(next.props.accessibilityState).toEqual({ disabled: true })
    expect(pressableOf(next as unknown as Node).props.android_ripple).toBeUndefined()
    expect(getByTestId("icon-ChevronRight").props.color).toBe(lightColors.textDisabled)
    expect(getByText("Today")).toBeTruthy()
  })

  it("makes the title as tall as the header actions", () => {
    const { getByTestId } = render(<DayHeader {...props} />)

    expect(StyleSheet.flatten(getByTestId("day-title").props.style).minHeight).toBe(size.touch)
  })

  it("keeps its width from day to day, so the chevrons stay in place", () => {
    const width = (date: Date) => {
      const screen = render(<DayHeader {...props} date={date} />)
      const { width: set } = StyleSheet.flatten(screen.getByTestId("day-title").props.style)
      screen.unmount()
      return set
    }

    expect(width(new Date())).toBeGreaterThan(0)
    expect(width(new Date())).toBe(width(props.date))
  })

  it("shrinks a long date to fit", () => {
    const { getByText } = render(<DayHeader {...props} />)

    const title = getByText("Sep 3, 2025")
    expect(title.props.numberOfLines).toBe(1)
    expect(title.props.adjustsFontSizeToFit).toBe(true)
  })
})
