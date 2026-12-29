import React from "react"
import { act, render, fireEvent } from "@testing-library/react-native"
import { StyleSheet } from "react-native"
import type { LocationCoords } from "../../../../types/global"
import type { Stay } from "../../../../utils/timeline"
import { StayRow, type StayActions } from "../StayRow"

let mockFontScale = 1
jest.mock("react-native/Libraries/Utilities/useWindowDimensions", () => ({
  __esModule: true,
  default: () => ({ width: 400, height: 800, scale: 2, fontScale: mockFontScale })
}))

const mockShowChoice = jest.fn()
jest.mock("../../../../services/modalService", () => ({
  showChoice: (options: unknown) => mockShowChoice(options)
}))

jest.mock("../../../../hooks/useTheme", () => ({
  useTheme: () => ({ colors: require("@colota/shared").lightColors })
}))

const HOME = { id: "AAAAAAAAAAAAAAAAAAAAAA", name: "Home", latitude: 0, longitude: 0, radius: 50, added: 1 }
const point = (timestamp: number) => ({ latitude: 0, longitude: 0, timestamp }) as LocationCoords
const stayAt = (place: typeof HOME | null): Stay => ({
  from: point(28_800),
  to: point(34_200),
  latitude: 0,
  longitude: 0,
  key: 28_800,
  number: 2,
  place
})

const renderRow = (place: typeof HOME | null, actions: StayActions, open = true) =>
  render(<StayRow stay={stayAt(place)} disabled={false} open={open} onPress={jest.fn()} actions={actions} />)

describe("StayRow", () => {
  beforeEach(() => mockShowChoice.mockReset())

  it("shows Name this place in an open row without a name", () => {
    const onName = jest.fn()
    const { getByTestId, queryByTestId } = renderRow(null, { onName })

    fireEvent.press(getByTestId("stay-name"))

    expect(onName).toHaveBeenCalledTimes(1)
    expect(queryByTestId("stay-more")).toBeNull()
  })

  it("shows no buttons in a closed row", () => {
    const { queryByTestId, getByTestId } = renderRow(null, { onName: jest.fn(), onEdit: jest.fn() }, false)

    expect(queryByTestId("stay-name")).toBeNull()
    expect(queryByTestId("stay-more")).toBeNull()
    expect(getByTestId("stay-row-28800").props.accessibilityState.expanded).toBe(false)
  })

  it("shows Edit and This wasn't in the More menu of a named place", async () => {
    const onEdit = jest.fn()
    const onNewPlace = jest.fn()
    const { getByTestId, queryByTestId } = renderRow(HOME, { onEdit, onNewPlace })
    expect(queryByTestId("stay-name")).toBeNull()

    mockShowChoice.mockResolvedValueOnce(1)
    await act(async () => fireEvent.press(getByTestId("stay-more")))
    const menu = mockShowChoice.mock.calls[0][0]
    expect(menu.title).toBe("Home")
    expect(menu.message).toContain("somewhere else")
    expect(menu.buttons.map((button: { text: string }) => button.text)).toEqual([
      "Edit Home",
      "This wasn't Home",
      "Cancel"
    ])
    expect(onNewPlace).toHaveBeenCalledTimes(1)
    expect(onEdit).not.toHaveBeenCalled()

    mockShowChoice.mockResolvedValueOnce(2)
    await act(async () => fireEvent.press(getByTestId("stay-more")))
    expect(onEdit).not.toHaveBeenCalled()
    expect(onNewPlace).toHaveBeenCalledTimes(1)
  })

  it("shows only Edit when a new place would not replace the name", async () => {
    const onEdit = jest.fn()
    const { getByTestId } = renderRow(HOME, { onEdit })

    mockShowChoice.mockResolvedValueOnce(0)
    await act(async () => fireEvent.press(getByTestId("stay-more")))
    const menu = mockShowChoice.mock.calls[0][0]
    expect(menu.buttons.map((button: { text: string }) => button.text)).toEqual(["Edit Home", "Cancel"])
    expect(menu.message).not.toContain("somewhere else")
    expect(onEdit).toHaveBeenCalledTimes(1)
  })

  it("shows no buttons while the places can't be read", () => {
    const { queryByTestId } = renderRow(null, {})

    expect(queryByTestId("stay-name")).toBeNull()
    expect(queryByTestId("stay-more")).toBeNull()
  })

  it("scales the ring with the text size", () => {
    mockFontScale = 2
    try {
      const { getByText } = renderRow(null, {})
      const ring = getByText("2").parent!.parent!
      expect(StyleSheet.flatten(ring.props.style)).toMatchObject({ width: 40, height: 40 })
    } finally {
      mockFontScale = 1
    }
  })
})
