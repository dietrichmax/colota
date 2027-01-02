/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import React from "react"
import { render, fireEvent, waitFor, act } from "@testing-library/react-native"
import { Geofence } from "../../types/global"

// --- Mocks ---

const mockGetGeofences = jest.fn()
const mockCreateGeofence = jest.fn().mockResolvedValue(2)
const mockUpdateGeofence = jest.fn().mockResolvedValue(true)
const mockDeleteGeofence = jest.fn().mockResolvedValue(true)

jest.mock("../../services/NativeLocationService", () => ({
  __esModule: true,
  default: {
    getGeofences: (...args: any[]) => mockGetGeofences(...args),
    createGeofence: (...args: any[]) => mockCreateGeofence(...args),
    updateGeofence: (...args: any[]) => mockUpdateGeofence(...args),
    deleteGeofence: (...args: any[]) => mockDeleteGeofence(...args)
  }
}))

const mockShowAlert = jest.fn()
const mockShowConfirm = jest.fn().mockResolvedValue(true)

jest.mock("../../services/modalService", () => ({
  showAlert: (...args: any[]) => mockShowAlert(...args),
  showConfirm: (...args: any[]) => mockShowConfirm(...args)
}))

jest.mock("react-native/Libraries/EventEmitter/NativeEventEmitter")

let mockGuard: { on: boolean; onLeave: (event: any) => void }
jest.mock("@react-navigation/native", () => ({
  usePreventRemove: (on: boolean, onLeave: any) => {
    mockGuard = { on, onLeave }
  }
}))

jest.mock("../../components/features/places/PlaceCircleMap", () => {
  const R = require("react")
  const { Pressable } = require("react-native")
  return { PlaceCircleMap: (props: any) => R.createElement(Pressable, { testID: "zone-map", ...props }) }
})

jest.mock("../../components/ui/BottomSheet", () => ({
  BottomSheet: ({ visible, onRequestClose, children }: any) => {
    const R = require("react")
    const { Pressable } = require("react-native")
    return visible ? R.createElement(Pressable, { testID: "sheet-scrim", onPress: onRequestClose }, children) : null
  }
}))

jest.mock("../../hooks/useTheme", () => ({
  useTheme: () => ({
    colors: {
      primary: "#0d9488",
      primaryDark: "#0d9488",
      border: "#e5e7eb",
      text: "#000",
      textSecondary: "#6b7280",
      textDisabled: "#d1d5db",
      textLight: "#9ca3af",
      textOnPrimary: "#fff",
      background: "#fff",
      card: "#fff",
      error: "#ef4444",
      warning: "#f59e0b",
      success: "#22c55e",
      placeholder: "#9ca3af"
    }
  })
}))

jest.mock("../../utils/geo", () => ({
  shortDistanceUnit: () => "m",
  formatShortDistance: (v: number) => `${v} m`,
  metersToInput: (v: number) => v,
  inputToMeters: (v: number) => v,
  newZoneRadius: () => 50
}))

jest.mock("../../utils/logger", () => ({
  logger: { debug: jest.fn(), error: jest.fn(), warn: jest.fn(), info: jest.fn() }
}))

jest.mock("../../components", () => {
  const R = require("react")
  const { View, Text, Pressable } = require("react-native")
  return {
    TextField: require("../../testing/componentStubs").TextFieldStub,
    Toggle: function (props: any) {
      return require("react").createElement(require("react-native").Switch, {
        testID: props.testID,
        value: props.value,
        onValueChange: props.onValueChange,
        disabled: props.disabled,
        accessibilityLabel: props.accessibilityLabel
      })
    },
    Container: ({ children }: any) => R.createElement(View, null, children),
    Divider: () => null,
    HeaderAction: ({ label, onPress, testID }: any) =>
      R.createElement(Pressable, { testID, onPress, accessibilityLabel: label }),
    Card: ({ children }: any) => R.createElement(View, null, children),
    Description: ({ children }: any) => R.createElement(Text, null, children),
    SettingRow: ({ label, hint, children }: any) =>
      R.createElement(
        View,
        null,
        R.createElement(Text, null, label),
        hint && R.createElement(Text, null, hint),
        children
      ),
    ListItem: ({ label, sub, onPress, testID }: any) =>
      R.createElement(
        Pressable,
        { testID, onPress, accessibilityRole: "button" },
        R.createElement(Text, null, label),
        R.createElement(Text, null, sub)
      ),
    Button: ({ title, onPress, disabled }: any) =>
      R.createElement(
        Pressable,
        {
          onPress,
          testID: `btn-${title.replace(/\s+/g, "-").toLowerCase()}`,
          accessibilityState: { disabled: !!disabled }
        },
        R.createElement(Text, null, title)
      ),
    FieldMessage: ({ children }: any) => R.createElement(Text, null, children)
  }
})

jest.mock("lucide-react-native", () => {
  const R = require("react")
  const { Text } = require("react-native")
  return {
    Check: (props: any) => R.createElement(Text, props, "Check"),
    Minus: () => null,
    Plus: () => null,
    Trash2: (props: any) => R.createElement(Text, props, "Trash2")
  }
})

const mockGoBack = jest.fn()
const mockNavigate = jest.fn()
const mockSetOptions = jest.fn()
const mockDispatch = jest.fn()
const mockNavigation = {
  goBack: mockGoBack,
  navigate: mockNavigate,
  setOptions: mockSetOptions,
  dispatch: mockDispatch
}

const mockExistingGeofence: Geofence = {
  id: 1,
  name: "Home",
  lat: 48.1,
  lon: 11.5,
  radius: 100,
  enabled: true,
  pauseTracking: true,
  pauseOnWifi: false,
  pauseOnMotionless: false,
  motionlessTimeoutMinutes: 10,
  heartbeatEnabled: false,
  heartbeatIntervalMinutes: 15
}

import { GeofenceEditorScreen } from "../GeofenceEditorScreen"

// --- Tests ---

describe("GeofenceEditorScreen", () => {
  beforeEach(() => {
    jest.clearAllMocks()
    mockGetGeofences.mockResolvedValue([mockExistingGeofence])
    mockShowConfirm.mockResolvedValue(true)
    mockDeleteGeofence.mockResolvedValue(true)
    mockUpdateGeofence.mockResolvedValue(true)
  })

  function renderEditAt(lat: number, lon: number) {
    return render(
      <GeofenceEditorScreen navigation={mockNavigation as any} route={{ params: { geofenceId: 1, lat, lon } } as any} />
    )
  }

  function renderEdit(geofenceId = 1) {
    return render(<GeofenceEditorScreen navigation={mockNavigation as any} route={{ params: { geofenceId } } as any} />)
  }

  function renderNew() {
    const view = render(
      <GeofenceEditorScreen navigation={mockNavigation as any} route={{ params: { lat: 48.1, lon: 11.5 } } as any} />
    )
    fireEvent.changeText(view.getByTestId("geofence-name-input"), "New Zone")
    return view
  }

  async function openGps(getByTestId: any) {
    await waitFor(() => expect(mockGetGeofences).toHaveBeenCalled())
    fireEvent.press(getByTestId("gps-while-paused-row"))
  }

  const headerRight = () => mockSetOptions.mock.calls.at(-1)[0].headerRight
  const pressDelete = () => act(() => headerRight()().props.onPress())

  it("promises the point at the center only up to 1 km, where leaving saves one", async () => {
    const { getByTestId, findByText, queryByText } = renderNew()

    fireEvent.changeText(getByTestId("geofence-radius-input"), "1000")
    expect(await findByText(/one point is saved at the center/)).toBeTruthy()

    fireEvent.changeText(getByTestId("geofence-radius-input"), "1001")
    expect(queryByText(/one point is saved at the center/)).toBeNull()
    expect(queryByText("Recording stops shortly after you arrive.")).toBeTruthy()
  })

  // --- Save button state ---

  it("save button is disabled when editing with no changes", async () => {
    const { getByTestId } = renderEdit()

    await waitFor(() => {
      expect(getByTestId("btn-save-geofence")).toBeTruthy()
    })

    expect(getByTestId("btn-save-geofence").props.accessibilityState.disabled).toBe(true)
  })

  it("save button enables after name change", async () => {
    const { getByTestId, getByDisplayValue } = renderEdit()

    await waitFor(() => {
      expect(getByDisplayValue("Home")).toBeTruthy()
    })

    fireEvent.changeText(getByDisplayValue("Home"), "Home Updated")

    await waitFor(() => {
      expect(getByTestId("btn-save-geofence").props.accessibilityState.disabled).toBe(false)
    })
  })

  it("save button enables after toggling WiFi pause", async () => {
    const { getByTestId } = renderEdit()

    await openGps(getByTestId)
    fireEvent(getByTestId("pause-wifi-toggle"), "onValueChange", true)

    await waitFor(() => {
      expect(getByTestId("btn-save-geofence").props.accessibilityState.disabled).toBe(false)
    })
  })

  it("save button is always enabled for new geofence", async () => {
    const { getByTestId } = renderNew()

    await waitFor(() => {
      expect(getByTestId("btn-save-geofence")).toBeTruthy()
    })

    expect(getByTestId("btn-save-geofence").props.accessibilityState.disabled).toBe(false)
  })

  // --- Delete ---

  it("offers Delete in the header only for a stored geofence", () => {
    renderNew()
    expect(headerRight()).toBeUndefined()

    renderEdit()
    expect(headerRight()().props.label).toBe("Delete geofence")
  })

  it("keeps the geofence when the delete question is declined", async () => {
    mockShowConfirm.mockResolvedValue(false)
    const { getByDisplayValue } = renderEdit()
    await waitFor(() => expect(getByDisplayValue("Home")).toBeTruthy())

    await pressDelete()

    expect(mockShowConfirm).toHaveBeenCalledWith(
      expect.objectContaining({ title: "Delete geofence", message: 'Delete "Home"?', destructive: true })
    )
    expect(mockDeleteGeofence).not.toHaveBeenCalled()
  })

  it("deletes the geofence and goes back after a yes", async () => {
    const { getByDisplayValue } = renderEdit()
    await waitFor(() => expect(getByDisplayValue("Home")).toBeTruthy())

    await pressDelete()

    expect(mockDeleteGeofence).toHaveBeenCalledWith(1)
    expect(mockGoBack).toHaveBeenCalled()
  })

  // --- Going back ---

  const leaveEvent = { data: { action: { type: "GO_BACK" } } }
  const goBack = () => act(async () => mockGuard.onLeave(leaveEvent))
  const goBackTwice = () =>
    act(async () => {
      mockGuard.onLeave(leaveEvent)
      mockGuard.onLeave(leaveEvent)
    })

  it("asks before it drops changes, and lets an unchanged geofence go", async () => {
    const { getByDisplayValue } = renderEdit()
    await waitFor(() => expect(getByDisplayValue("Home")).toBeTruthy())
    expect(mockGuard.on).toBe(false)

    fireEvent.changeText(getByDisplayValue("Home"), "Flat")
    expect(mockGuard.on).toBe(true)

    mockShowConfirm.mockResolvedValue(false)
    await goBack()
    expect(mockShowConfirm).toHaveBeenCalledWith(expect.objectContaining({ title: "Discard changes?" }))
    expect(mockDispatch).not.toHaveBeenCalled()

    mockShowConfirm.mockResolvedValue(true)
    await goBack()
    expect(mockDispatch).toHaveBeenCalledWith({ type: "GO_BACK" })
  })

  it("asks once when Back is pressed twice, so the second answer can't close the list too", async () => {
    let answer: (discard: boolean) => void = () => {}
    mockShowConfirm.mockReturnValue(new Promise((resolve) => (answer = resolve)))
    renderNew()

    await goBackTwice()
    expect(mockShowConfirm).toHaveBeenCalledTimes(1)

    await act(async () => answer(true))
    expect(mockDispatch).toHaveBeenCalledTimes(1)
  })

  it("ignores Back while the geofence is being saved", async () => {
    mockGetGeofences.mockResolvedValue([])
    let saved: () => void = () => {}
    mockCreateGeofence.mockReturnValueOnce(new Promise<void>((resolve) => (saved = resolve)))
    const { getByText } = renderNew()
    fireEvent.press(getByText("Save geofence"))
    await waitFor(() => expect(mockCreateGeofence).toHaveBeenCalled())

    await goBack()
    expect(mockShowConfirm).not.toHaveBeenCalled()
    expect(mockDispatch).not.toHaveBeenCalled()

    await act(async () => saved())
    expect(mockGoBack).toHaveBeenCalledTimes(1)
  })

  it("leaves without the discard question after Delete, even with changes", async () => {
    const { getByDisplayValue } = renderEdit()
    await waitFor(() => expect(getByDisplayValue("Home")).toBeTruthy())
    fireEvent.changeText(getByDisplayValue("Home"), "Flat")

    await pressDelete()
    await goBack()

    expect(mockShowConfirm).toHaveBeenCalledTimes(1)
    expect(mockShowConfirm).toHaveBeenCalledWith(expect.objectContaining({ title: "Delete geofence" }))
    expect(mockDispatch).toHaveBeenCalled()
  })

  it("always asks for a new geofence, whose location is already picked", () => {
    render(
      <GeofenceEditorScreen navigation={mockNavigation as any} route={{ params: { lat: 48.1, lon: 11.5 } } as any} />
    )
    expect(mockGuard.on).toBe(true)
  })

  it("leaves without the question after a save", async () => {
    mockGetGeofences.mockResolvedValue([])
    const { getByText } = renderNew()
    fireEvent.press(getByText("Save geofence"))
    await waitFor(() => expect(mockGoBack).toHaveBeenCalled())

    await goBack()

    expect(mockShowConfirm).not.toHaveBeenCalled()
    expect(mockDispatch).toHaveBeenCalled()
  })

  // --- Save flow ---

  it("calls updateGeofence with changed values on save", async () => {
    const { getByTestId, getByDisplayValue } = renderEdit()

    await waitFor(() => {
      expect(getByDisplayValue("Home")).toBeTruthy()
    })

    fireEvent.changeText(getByDisplayValue("Home"), "Home Renamed")
    fireEvent.press(getByTestId("btn-save-geofence"))

    await waitFor(() => {
      expect(mockUpdateGeofence).toHaveBeenCalledWith(expect.objectContaining({ id: 1, name: "Home Renamed" }))
      expect(mockGoBack).toHaveBeenCalled()
    })
  })

  it("saves a new zone at the picked location with the default radius", async () => {
    mockGetGeofences.mockResolvedValue([])
    const { getByText } = renderNew()

    fireEvent.press(getByText("Save geofence"))

    await waitFor(() =>
      expect(mockCreateGeofence).toHaveBeenCalledWith(
        expect.objectContaining({ name: "New Zone", lat: 48.1, lon: 11.5, radius: 50 })
      )
    )
  })

  it("refuses to save a zone with no name and says why", async () => {
    const { getByText, getByDisplayValue } = renderNew()

    fireEvent.changeText(getByDisplayValue("New Zone"), " ")
    fireEvent.press(getByText("Save geofence"))

    await waitFor(() => expect(mockShowAlert).toHaveBeenCalledWith("Missing Name", "Please enter a name.", "warning"))
  })

  it("refuses to rename a zone to a name another zone has", async () => {
    mockGetGeofences.mockResolvedValue([mockExistingGeofence, { ...mockExistingGeofence, id: 2, name: "Work" }])
    const { getByText, getByDisplayValue } = renderEdit()
    await waitFor(() => expect(getByDisplayValue("Home")).toBeTruthy())

    fireEvent.changeText(getByDisplayValue("Home"), "Work ")
    fireEvent.press(getByText("Save geofence"))

    await waitFor(() =>
      expect(mockShowAlert).toHaveBeenCalledWith(
        "Name already in use",
        'A geofence named "Work" already exists.',
        "warning"
      )
    )
    expect(mockUpdateGeofence).not.toHaveBeenCalled()
    expect(mockGoBack).not.toHaveBeenCalled()
  })

  it("refuses a new zone with a name another zone has", async () => {
    mockGetGeofences.mockResolvedValue([{ ...mockExistingGeofence, name: "New Zone" }])
    const { getByText } = renderNew()

    fireEvent.press(getByText("Save geofence"))

    await waitFor(() =>
      expect(mockShowAlert).toHaveBeenCalledWith("Name already in use", expect.any(String), "warning")
    )
    expect(mockCreateGeofence).not.toHaveBeenCalled()
  })

  it("still saves other edits of a zone that already shares its name", async () => {
    mockGetGeofences.mockResolvedValue([mockExistingGeofence, { ...mockExistingGeofence, id: 2 }])
    const { getByTestId, getByText, getByDisplayValue } = renderEdit()
    await waitFor(() => expect(getByDisplayValue("Home")).toBeTruthy())

    fireEvent.changeText(getByTestId("geofence-radius-input"), "200")
    fireEvent.press(getByText("Save geofence"))

    await waitFor(() =>
      expect(mockUpdateGeofence).toHaveBeenCalledWith(expect.objectContaining({ id: 1, radius: 200 }))
    )
  })

  it("an empty heartbeat interval blocks Save only while it shows", async () => {
    mockGetGeofences.mockResolvedValue([{ ...mockExistingGeofence, heartbeatIntervalMinutes: 30 }])
    const { getByTestId, queryByTestId, getByText, getByDisplayValue } = renderEdit()
    await waitFor(() => expect(getByDisplayValue("Home")).toBeTruthy())
    const saveDisabled = () => getByTestId("btn-save-geofence").props.accessibilityState.disabled

    fireEvent(getByTestId("heartbeat-toggle"), "valueChange", true)
    // Minutes are stored whole, so the keyboard offers no decimal point.
    expect(getByTestId("heartbeat-interval-input").props.keyboardType).toBe("number-pad")
    fireEvent.changeText(getByTestId("heartbeat-interval-input"), "")
    expect(saveDisabled()).toBe(true)

    fireEvent(getByTestId("pause-tracking-toggle"), "valueChange", false)
    expect(queryByTestId("heartbeat-interval-input")).toBeNull()
    expect(saveDisabled()).toBe(false)

    fireEvent.press(getByText("Save geofence"))
    await waitFor(() =>
      expect(mockUpdateGeofence).toHaveBeenCalledWith(expect.objectContaining({ heartbeatIntervalMinutes: 30 }))
    )
  })

  it("puts the stored timeout back when the GPS sheet closes on an empty one", async () => {
    const { getByTestId, getByText, getByDisplayValue } = renderEdit()
    await waitFor(() => expect(getByDisplayValue("Home")).toBeTruthy())
    await openGps(getByTestId)
    fireEvent(getByTestId("pause-motionless-toggle"), "valueChange", true)
    expect(getByTestId("motionless-timeout-input").props.keyboardType).toBe("number-pad")
    fireEvent.changeText(getByTestId("motionless-timeout-input"), "")
    expect(getByText("Must be at least 1 minute")).toBeTruthy()

    expect(getByTestId("btn-done").props.accessibilityState.disabled).toBe(true)

    fireEvent.press(getByTestId("sheet-scrim"))
    await openGps(getByTestId)

    expect(getByTestId("motionless-timeout-input").props.value).toBe("10")
  })

  it("hides the GPS options and the heartbeat while the geofence is recorded, and keeps their values", async () => {
    mockGetGeofences.mockResolvedValue([{ ...mockExistingGeofence, pauseOnWifi: true, heartbeatEnabled: true }])
    const { getByTestId, queryByTestId, getByText } = renderEdit()
    await waitFor(() => expect(getByText("GPS off on WiFi")).toBeTruthy())

    fireEvent(getByTestId("pause-tracking-toggle"), "valueChange", false)
    expect(queryByTestId("gps-while-paused-row")).toBeNull()
    expect(queryByTestId("heartbeat-toggle")).toBeNull()
    expect(getByText("Recorded as usual. Turn this on for the GPS options and the heartbeat.")).toBeTruthy()

    fireEvent.press(getByText("Save geofence"))
    await waitFor(() =>
      expect(mockUpdateGeofence).toHaveBeenCalledWith(
        expect.objectContaining({ pauseTracking: false, pauseOnWifi: true, heartbeatEnabled: true })
      )
    )
  })

  it.each(["", "0", "12a"])("refuses the radius %p instead of saving the last valid one", async (typed) => {
    const { getByTestId, getByText, getByDisplayValue } = renderEdit()
    await waitFor(() => expect(getByDisplayValue("Home")).toBeTruthy())

    fireEvent.changeText(getByTestId("geofence-radius-input"), "1")
    fireEvent.changeText(getByTestId("geofence-radius-input"), typed)
    fireEvent.press(getByText("Save geofence"))

    await waitFor(() =>
      expect(mockShowAlert).toHaveBeenCalledWith("Invalid Radius", "Please enter a valid radius.", "warning")
    )
    expect(mockUpdateGeofence).not.toHaveBeenCalled()
  })

  it("saves a moved zone, which delete-and-recreate was the only way to do before", async () => {
    const { getByText } = renderEditAt(40.7, -74)

    await waitFor(() => expect(getByText("Save geofence")).toBeTruthy())
    fireEvent.press(getByText("Save geofence"))

    await waitFor(() =>
      expect(mockUpdateGeofence).toHaveBeenCalledWith(expect.objectContaining({ id: 1, lat: 40.7, lon: -74 }))
    )
  })

  it("says in the sheet that GPS keeps running until it is turned off", async () => {
    const { getByText, getByTestId, getByLabelText } = renderNew()
    expect(getByText("GPS stays on")).toBeTruthy()

    await openGps(getByTestId)

    expect(getByText("Runs to notice when you leave. Turn it off to save battery.")).toBeTruthy()
    expect(getByLabelText("Turn GPS off on WiFi").props.value).toBe(false)
    expect(getByLabelText("Turn GPS off without movement").props.value).toBe(false)
  })

  it("explains what brings GPS back only when both switches are on", async () => {
    const { queryByText, getByTestId } = renderNew()
    const note = "With both on, GPS comes back only when WiFi is gone and the phone moves."
    await openGps(getByTestId)

    fireEvent(getByTestId("pause-wifi-toggle"), "valueChange", true)
    expect(queryByText(note)).toBeNull()

    fireEvent(getByTestId("pause-motionless-toggle"), "valueChange", true)
    expect(queryByText(note)).toBeTruthy()
  })

  it("moves the circle with the radius buttons, and starts at the smallest when the field is empty", async () => {
    const { getByTestId } = renderNew()
    const radius = () => getByTestId("zone-map").props.radius

    fireEvent.press(getByTestId("geofence-radius-input-up"))
    expect(radius()).toBe(60)

    fireEvent.changeText(getByTestId("geofence-radius-input"), "")
    fireEvent.press(getByTestId("geofence-radius-input-up"))
    expect(radius()).toBe(10)
    expect(getByTestId("geofence-radius-input").props.value).toBe("10")
  })

  it("draws the other geofences on the map", async () => {
    mockGetGeofences.mockResolvedValue([mockExistingGeofence, { ...mockExistingGeofence, id: 2, name: "Work" }])
    const { getByTestId } = renderEdit()

    await waitFor(() => expect(getByTestId("zone-map").props.others).toEqual([expect.objectContaining({ id: 2 })]))
  })

  it.each(["zone-map", "change-location-btn"])("opens Place Zone with the draft from %s", async (testID) => {
    const { getByTestId } = renderEdit()
    await waitFor(() => expect(getByTestId("zone-map")).toBeTruthy())

    fireEvent.press(getByTestId(testID))

    expect(mockNavigate).toHaveBeenCalledWith("Place Zone", {
      geofenceId: 1,
      name: "Home",
      radius: 100,
      lat: 48.1,
      lon: 11.5
    })
  })
})
