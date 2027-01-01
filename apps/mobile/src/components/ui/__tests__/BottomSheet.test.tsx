import React from "react"
import { Modal, PanResponder, Text, type PanResponderCallbacks } from "react-native"
import { act, fireEvent, render } from "@testing-library/react-native"
import { size } from "../../../constants"
import { BottomSheet } from "../BottomSheet"

jest.mock("../../../hooks/useTheme", () => ({
  useTheme: () => ({ colors: require("@colota/shared").lightColors })
}))
jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 24, left: 0 })
}))

// jest has no touch system, so the test calls the pan handlers' callbacks directly.
let pan: PanResponderCallbacks
const pull = (dy: number) => act(() => pan.onPanResponderRelease!({} as any, { dy } as any))

const show = () => {
  const onRequestClose = jest.fn()
  const view = render(
    <BottomSheet visible title="Map layers" onRequestClose={onRequestClose}>
      <Text>Basemap</Text>
    </BottomSheet>
  )
  return { onRequestClose, ...view }
}

beforeEach(() => {
  const create = PanResponder.create
  jest.spyOn(PanResponder, "create").mockImplementation((config) => {
    pan = config
    return create(config)
  })
})
afterEach(() => jest.restoreAllMocks())

describe("BottomSheet", () => {
  it("closes on a press above it and on Back", () => {
    const { onRequestClose, getByRole, UNSAFE_getByType } = show()
    fireEvent.press(getByRole("button", { name: "Close" }))
    expect(onRequestClose).toHaveBeenCalledTimes(1)
    fireEvent(UNSAFE_getByType(Modal), "requestClose")
    expect(onRequestClose).toHaveBeenCalledTimes(2)
  })

  it("closes on a pull longer than a finger is wide and stays open on a shorter one", () => {
    const { onRequestClose } = show()
    pull(size.touch)
    expect(onRequestClose).not.toHaveBeenCalled()
    pull(size.touch + 1)
    expect(onRequestClose).toHaveBeenCalledTimes(1)
  })
})
