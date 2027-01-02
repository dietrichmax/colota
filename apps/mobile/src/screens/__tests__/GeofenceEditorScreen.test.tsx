/**
 * Copyright (C) 2026 Max Dietrich
 * Licensed under the GNU AGPLv3. See LICENSE in the project root for details.
 */

import React from "react"
import { render, fireEvent, waitFor } from "@testing-library/react-native"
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
    SectionTitle: ({ children, hint }: any) =>
      R.createElement(View, null, R.createElement(Text, null, children), hint && R.createElement(Text, null, hint)),
    Card: ({ children }: any) => R.createElement(View, null, children),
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
    Trash2: (props: any) => R.createElement(Text, props, "Trash2")
  }
})

const mockGoBack = jest.fn()
const mockNavigate = jest.fn()
const mockNavigation = { goBack: mockGoBack, navigate: mockNavigate }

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

    await waitFor(() => {
      expect(getByTestId("pause-wifi-toggle")).toBeTruthy()
    })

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

  // --- Delete button ---

  it("delete button is shown when editing", async () => {
    const { getByTestId } = renderEdit()

    await waitFor(() => {
      expect(getByTestId("btn-delete-geofence")).toBeTruthy()
    })
  })

  it("delete button is not shown for new geofence", async () => {
    const { queryByTestId } = renderNew()

    await waitFor(() => {
      expect(queryByTestId("btn-delete-geofence")).toBeNull()
    })
  })

  it("delete shows confirmation dialog", async () => {
    mockShowConfirm.mockResolvedValue(false)
    const { getByTestId } = renderEdit()

    await waitFor(() => {
      expect(getByTestId("btn-delete-geofence")).toBeTruthy()
    })

    fireEvent.press(getByTestId("btn-delete-geofence"))

    await waitFor(() => {
      expect(mockShowConfirm).toHaveBeenCalledWith(
        expect.objectContaining({
          title: "Delete geofence",
          message: 'Delete "Home"?',
          confirmText: "Delete",
          destructive: true
        })
      )
    })

    expect(mockDeleteGeofence).not.toHaveBeenCalled()
  })

  it("calls deleteGeofence and navigates back after confirmation", async () => {
    const { getByTestId } = renderEdit()

    await waitFor(() => {
      expect(getByTestId("btn-delete-geofence")).toBeTruthy()
    })

    fireEvent.press(getByTestId("btn-delete-geofence"))

    await waitFor(() => {
      expect(mockDeleteGeofence).toHaveBeenCalledWith(1)
      expect(mockGoBack).toHaveBeenCalled()
    })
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

  it.each([
    ["heartbeat-toggle", "heartbeat-interval-input"],
    ["pause-motionless-toggle", "motionless-timeout-input"]
  ])("an empty field behind %s blocks Save only while it shows", async (toggle, input) => {
    const stored = { motionlessTimeoutMinutes: 5, heartbeatIntervalMinutes: 30 }
    mockGetGeofences.mockResolvedValue([{ ...mockExistingGeofence, ...stored }])
    const { getByTestId, queryByTestId, getByText, getByDisplayValue } = renderEdit()
    await waitFor(() => expect(getByDisplayValue("Home")).toBeTruthy())
    const saveDisabled = () => getByTestId("btn-save-geofence").props.accessibilityState.disabled

    fireEvent(getByTestId(toggle), "valueChange", true)
    fireEvent.changeText(getByTestId(input), "")
    expect(saveDisabled()).toBe(true)

    fireEvent(getByTestId("pause-tracking-toggle"), "valueChange", false)
    expect(queryByTestId(input)).toBeNull()
    expect(saveDisabled()).toBe(false)

    fireEvent.press(getByText("Save geofence"))
    await waitFor(() => expect(mockUpdateGeofence).toHaveBeenCalledWith(expect.objectContaining(stored)))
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

  it("says GPS keeps running in a zone until it is turned off, so nobody expects a zone alone to save battery", async () => {
    const { getByText, queryByText, getByLabelText } = renderNew()
    const hint = "Runs to notice when you leave. Turn it off to save battery."

    expect(getByText(hint)).toBeTruthy()
    expect(getByLabelText("Turn GPS off on WiFi").props.value).toBe(false)
    expect(getByLabelText("Turn GPS off without movement").props.value).toBe(false)

    // With recording on, GPS runs to record and neither switch can turn it off.
    fireEvent(getByLabelText("Don't record in zone"), "valueChange", false)
    expect(queryByText(hint)).toBeNull()
  })

  it("explains what brings GPS back only when both switches hold it off", async () => {
    const { queryByText, getByTestId } = renderNew()
    const note = "With both on, GPS comes back only when WiFi is gone and the phone moves."

    fireEvent(getByTestId("pause-wifi-toggle"), "valueChange", true)
    expect(queryByText(note)).toBeNull()

    fireEvent(getByTestId("pause-motionless-toggle"), "valueChange", true)
    expect(queryByText(note)).toBeTruthy()
  })

  it("opens Place Zone carrying the draft, so the radius is drawn as it will be", async () => {
    const { getByTestId } = renderEdit()

    await waitFor(() => expect(getByTestId("place-zone-row")).toBeTruthy())
    fireEvent.press(getByTestId("place-zone-row"))

    expect(mockNavigate).toHaveBeenCalledWith(
      "Place Zone",
      expect.objectContaining({ geofenceId: 1, name: "Home", lat: 48.1, lon: 11.5 })
    )
  })
})
