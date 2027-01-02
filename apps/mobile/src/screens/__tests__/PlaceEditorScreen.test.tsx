import React from "react"
import { act, fireEvent, render, waitFor } from "@testing-library/react-native"

const mockGetPlaces = jest.fn()
const mockSavePlaces = jest.fn()
const mockNewPlaceId = jest.fn()

jest.mock("../../services/NativeLocationService", () => ({
  __esModule: true,
  default: {
    getPlaces: (...args: unknown[]) => mockGetPlaces(...args),
    savePlaces: (...args: unknown[]) => mockSavePlaces(...args),
    newPlaceId: (...args: unknown[]) => mockNewPlaceId(...args)
  }
}))

const mockShowAlert = jest.fn()
const mockShowConfirm = jest.fn()
jest.mock("../../services/modalService", () => ({
  showAlert: (...args: unknown[]) => mockShowAlert(...args),
  showConfirm: (...args: unknown[]) => mockShowConfirm(...args)
}))

jest.mock("../../hooks/useTheme", () => ({
  useTheme: () => ({ colors: require("@colota/shared").lightColors })
}))

jest.mock("../../utils/geo", () => ({
  shortDistanceUnit: () => "m",
  metersToInput: (m: number) => m
}))

jest.mock("../../utils/logger", () => ({
  logger: { debug: jest.fn(), error: jest.fn(), warn: jest.fn(), info: jest.fn() }
}))

jest.mock("../../components/features/places/PlaceCircleMap", () => {
  const R = require("react")
  const { Text } = require("react-native")
  return {
    PlaceCircleMap: ({ radius, latitude, longitude }: any) =>
      R.createElement(Text, { testID: "place-map" }, `${latitude},${longitude},${radius}`)
  }
})

jest.mock("../../components", () => {
  const R = require("react")
  const { View, Text, Pressable } = require("react-native")
  return {
    ScreenLoading: () => null,
    TextField: require("../../testing/componentStubs").TextFieldStub,
    Container: ({ children }: any) => R.createElement(View, null, children),
    Card: ({ children }: any) => R.createElement(View, null, children),
    ChipGroup: ({ options, selected, onSelect }: any) =>
      R.createElement(
        View,
        null,
        options.map((option: any) =>
          R.createElement(Pressable, {
            key: option.value,
            testID: option.testID,
            accessibilityState: { checked: option.value === selected },
            onPress: () => onSelect(option.value)
          })
        )
      ),
    Button: ({ title, onPress, disabled, testID }: any) =>
      R.createElement(
        Pressable,
        { testID, onPress, disabled, accessibilityState: { disabled: !!disabled } },
        R.createElement(Text, null, title)
      )
  }
})

const mockSyncPlaces = jest.fn()
jest.mock("../../utils/placeSync", () => ({
  syncPlaces: (...args: unknown[]) => mockSyncPlaces(...args)
}))

import { PlaceEditorScreen } from "../PlaceEditorScreen"

const HOME_ID = "AAAAAAAAAAAAAAAAAAAAAA"
const NEW_ID = "BBBBBBBBBBBBBBBBBBBBBA"
const HOME = { id: HOME_ID, name: "Home", lat: 481_000_000, lon: 115_000_000, radius: 75, added: 1_700_000_000 }
const stored = (...places: object[]) => JSON.stringify({ places })

const navigation = { goBack: jest.fn(), setOptions: jest.fn() }
const renderEditor = (params: object) =>
  render(<PlaceEditorScreen navigation={navigation as any} route={{ params } as any} />)
const saved = () => JSON.parse(mockSavePlaces.mock.calls.at(-1)[1]).places

beforeEach(() => {
  jest.clearAllMocks()
  mockGetPlaces.mockResolvedValue(stored(HOME))
  mockSavePlaces.mockResolvedValue(true)
  mockNewPlaceId.mockResolvedValue(NEW_ID)
  mockShowConfirm.mockResolvedValue(true)
  mockSyncPlaces.mockResolvedValue(false)
})

describe("naming a new place", () => {
  it("stores the place at the stay with the picked radius and goes back", async () => {
    const { getByTestId } = renderEditor({ latitude: 48.2, longitude: 11.6 })

    fireEvent.changeText(getByTestId("place-name-input"), "  Café  ")
    fireEvent.press(getByTestId("radius-100"))
    expect(getByTestId("place-map").props.children).toBe("48.2,11.6,100")
    await act(async () => fireEvent.press(getByTestId("place-save-btn")))

    expect(mockSavePlaces).toHaveBeenCalledWith(stored(HOME), expect.any(String))
    expect(saved()).toEqual([
      HOME,
      { id: NEW_ID, name: "Café", lat: 482_000_000, lon: 116_000_000, radius: 100, added: expect.any(Number) }
    ])
    expect(navigation.goBack).toHaveBeenCalled()
  })

  it("starts with the name, center and radius of a geofence, ready to save", async () => {
    const { getByTestId } = renderEditor({ latitude: 48.2, longitude: 11.6, name: "Gym", radius: 150 })

    expect(getByTestId("place-name-input").props.value).toBe("Gym")
    expect(getByTestId("place-name-input").props.autoFocus).toBe(false)
    expect(getByTestId("radius-150").props.accessibilityState.checked).toBe(true)
    await act(async () => fireEvent.press(getByTestId("place-save-btn")))

    expect(saved()[1]).toMatchObject({ name: "Gym", lat: 482_000_000, lon: 116_000_000, radius: 150 })
  })

  it("keeps the geofence's radius on offer after another one is picked", () => {
    const { getByTestId } = renderEditor({ latitude: 48.2, longitude: 11.6, name: "Gym", radius: 150 })

    fireEvent.press(getByTestId("radius-50"))
    expect(getByTestId("radius-150")).toBeTruthy()
  })

  it("offers only radii that reach the stay from the geofence's center", () => {
    const { getByTestId, queryByTestId } = renderEditor({
      latitude: 48.2,
      longitude: 11.6,
      name: "Gym",
      radius: 150,
      minRadius: 80
    })

    for (const radius of [25, 50]) expect(queryByTestId(`radius-${radius}`)).toBeNull()
    for (const radius of [100, 150, 200]) expect(getByTestId(`radius-${radius}`)).toBeTruthy()
  })

  it("syncs the new place at once, past the wait between syncs, and goes back without waiting for the server", async () => {
    mockSyncPlaces.mockReturnValue(new Promise(() => {}))
    const { getByTestId } = renderEditor({ latitude: 48.2, longitude: 11.6 })

    fireEvent.changeText(getByTestId("place-name-input"), "Café")
    await act(async () => fireEvent.press(getByTestId("place-save-btn")))

    expect(mockSyncPlaces).toHaveBeenCalledWith(true)
    expect(navigation.goBack).toHaveBeenCalled()
  })

  it("starts at 50 m and keeps Save off until the name holds more than spaces", () => {
    const { getByTestId, queryByTestId } = renderEditor({ latitude: 48.2, longitude: 11.6 })

    expect(getByTestId("radius-50").props.accessibilityState.checked).toBe(true)
    fireEvent.changeText(getByTestId("place-name-input"), "   ")
    expect(getByTestId("place-save-btn").props.accessibilityState.disabled).toBe(true)
    expect(queryByTestId("place-delete-btn")).toBeNull()
  })

  it("stores nothing and stays when native can't make an ID", async () => {
    mockNewPlaceId.mockRejectedValue(new Error("keystore"))
    const { getByTestId } = renderEditor({ latitude: 48.2, longitude: 11.6 })

    fireEvent.changeText(getByTestId("place-name-input"), "Café")
    await act(async () => fireEvent.press(getByTestId("place-save-btn")))

    expect(mockSavePlaces).not.toHaveBeenCalled()
    expect(mockSyncPlaces).not.toHaveBeenCalled()
    expect(mockShowAlert).toHaveBeenCalledWith("Error", "The place couldn't be saved.", "error")
    expect(navigation.goBack).not.toHaveBeenCalled()
  })

  it("says the places couldn't be opened and stores nothing over a list it can't read", async () => {
    mockGetPlaces.mockResolvedValue("{")
    const { getByTestId } = renderEditor({ latitude: 48.2, longitude: 11.6 })

    fireEvent.changeText(getByTestId("place-name-input"), "Café")
    await act(async () => fireEvent.press(getByTestId("place-save-btn")))

    expect(mockSavePlaces).not.toHaveBeenCalled()
    expect(mockShowAlert).toHaveBeenCalledWith(
      "Error",
      "Your places couldn't be opened, so nothing was saved.",
      "error"
    )
    expect(navigation.goBack).not.toHaveBeenCalled()
  })
})

describe("renaming a place", () => {
  it("opens on the place, its own radius offered beside the chips, under its name as the title", async () => {
    const { getByTestId } = renderEditor({ placeId: HOME_ID })

    await waitFor(() => expect(getByTestId("place-name-input").props.value).toBe("Home"))
    expect(getByTestId("radius-75").props.accessibilityState.checked).toBe(true)
    expect(navigation.setOptions).toHaveBeenCalledWith({ headerTitle: "Home" })
  })

  it("keeps Save off until the name or the radius changes, as the geofence editor does", async () => {
    const { getByTestId } = renderEditor({ placeId: HOME_ID })
    await waitFor(() => expect(getByTestId("place-name-input").props.value).toBe("Home"))
    expect(getByTestId("place-save-btn").props.accessibilityState.disabled).toBe(true)

    fireEvent.press(getByTestId("radius-100"))
    expect(getByTestId("place-save-btn").props.accessibilityState.disabled).toBe(false)
  })

  it("keeps the place's ID, centre and date, so its visits stay its own", async () => {
    const { getByTestId } = renderEditor({ placeId: HOME_ID })
    await waitFor(() => expect(getByTestId("place-name-input").props.value).toBe("Home"))

    fireEvent.changeText(getByTestId("place-name-input"), "Flat")
    await act(async () => fireEvent.press(getByTestId("place-save-btn")))

    expect(mockNewPlaceId).not.toHaveBeenCalled()
    expect(saved()).toEqual([{ ...HOME, name: "Flat" }])
  })

  it("deletes the place after a destructive confirm", async () => {
    const { getByTestId } = renderEditor({ placeId: HOME_ID })
    await waitFor(() => expect(getByTestId("place-name-input").props.value).toBe("Home"))

    await act(async () => fireEvent.press(getByTestId("place-delete-btn")))

    expect(mockShowConfirm).toHaveBeenCalledWith(expect.objectContaining({ title: "Delete Home?", destructive: true }))
    expect(saved()).toEqual([])
    expect(mockSyncPlaces).toHaveBeenCalledWith(true)
    expect(navigation.goBack).toHaveBeenCalled()
  })

  it("keeps the place when the confirm is dismissed", async () => {
    mockShowConfirm.mockResolvedValue(false)
    const { getByTestId } = renderEditor({ placeId: HOME_ID })
    await waitFor(() => expect(getByTestId("place-name-input").props.value).toBe("Home"))

    await act(async () => fireEvent.press(getByTestId("place-delete-btn")))

    expect(mockSavePlaces).not.toHaveBeenCalled()
  })

  it("goes back with a message when the place is gone, as another save may have deleted it", async () => {
    mockGetPlaces.mockResolvedValue(stored())
    renderEditor({ placeId: HOME_ID })

    await waitFor(() => expect(navigation.goBack).toHaveBeenCalled())
    expect(mockShowAlert).toHaveBeenCalledWith("Error", "The place couldn't be opened.", "error")
  })
})
