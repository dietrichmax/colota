import React from "react"
import { render, fireEvent, within } from "@testing-library/react-native"
import { DEFAULT_SETTINGS, API_TEMPLATES, Settings } from "../../types/global"

// --- Mocks ---

const mockSetSettings = jest.fn().mockResolvedValue(undefined)
const mockRestartTracking = jest.fn().mockResolvedValue(undefined)
let mockSettings: Settings = { ...DEFAULT_SETTINGS }

jest.mock("../../contexts/TrackingProvider", () => ({
  useTracking: () => ({
    settings: mockSettings,
    setSettings: mockSetSettings,
    restartTracking: mockRestartTracking
  })
}))

jest.mock("../../hooks/useTheme", () => ({
  useTheme: () => ({
    colors: {
      primary: "#0d9488",
      primaryDark: "#115E59",
      border: "#e5e7eb",
      text: "#000",
      textSecondary: "#6b7280",
      textLight: "#9ca3af",
      background: "#fff",
      info: "#3b82f6",
      success: "#22c55e",
      error: "#ef4444",
      card: "#fff",
      backgroundElevated: "#f9fafb",
      placeholder: "#9ca3af",
      textOnPrimary: "#fff"
    }
  })
}))

const mockDebouncedSaveAndRestart = jest.fn()
const mockCancelDebouncedSave = jest.fn()
const mockImmediateSaveAndRestart = jest.fn()

jest.mock("../../hooks/useAutoSave", () => ({
  useAutoSave: () => ({
    saving: false,
    saveSuccess: false,
    debouncedSaveAndRestart: mockDebouncedSaveAndRestart,
    cancelDebouncedSave: mockCancelDebouncedSave,
    immediateSaveAndRestart: mockImmediateSaveAndRestart
  })
}))

jest.mock("../../services/NativeLocationService", () => ({
  __esModule: true,
  default: {
    copyToClipboard: jest.fn().mockResolvedValue(undefined)
  }
}))

// Mock barrel exports to avoid native module imports
jest.mock("../../components", () => {
  const R = require("react")
  const { View, Text, Pressable } = require("react-native")
  return {
    IconButton: require("../../testing/componentStubs").IconButtonStub,
    TextField: require("../../testing/componentStubs").TextFieldStub,
    Button: function (props: any) {
      return require("react").createElement(
        require("react-native").Pressable,
        { testID: props.testID, onPress: props.onPress, disabled: props.disabled, accessibilityRole: "button" },
        require("react").createElement(require("react-native").Text, null, props.title)
      )
    },
    Toggle: ({ testID, value, onValueChange, disabled, accessibilityLabel }: any) =>
      R.createElement(Pressable, {
        testID,
        onPress: () => onValueChange(!value),
        disabled,
        accessibilityLabel,
        accessibilityRole: "switch",
        accessibilityState: { checked: value, disabled }
      }),
    SettingRow: ({ label, hint, children }: any) =>
      R.createElement(
        View,
        null,
        R.createElement(Text, null, label),
        hint ? R.createElement(Text, null, hint) : null,
        children
      ),
    SectionTitle: ({ children }: any) => R.createElement(Text, null, children),
    FloatingSaveIndicator: () => null,
    Container: ({ children }: any) => R.createElement(View, null, children),
    Divider: () => R.createElement(View, null),
    Card: ({ children }: any) => R.createElement(View, null, children),
    ListItem: ({ testID, label, sub, onPress }: any) =>
      R.createElement(
        Pressable,
        { testID, onPress, accessibilityRole: "button" },
        R.createElement(Text, null, label),
        sub ? R.createElement(Text, null, sub) : null
      ),
    RadioRow: ({ testID, label, sub, selected, disabled, onPress }: any) =>
      R.createElement(
        Pressable,
        {
          testID,
          onPress,
          disabled,
          accessibilityRole: "radio",
          accessibilityState: { checked: selected, disabled }
        },
        R.createElement(Text, null, label),
        sub ? R.createElement(Text, null, sub) : null
      ),
    ChipGroup: ({ options, selected, onSelect }: any) =>
      R.createElement(
        View,
        null,
        options.map((opt: any) =>
          R.createElement(
            Pressable,
            { key: opt.value, onPress: () => onSelect(opt.value) },
            R.createElement(Text, null, opt.label, selected === opt.value ? " (selected)" : "")
          )
        )
      )
  }
})

import { ApiSettingsScreen } from "../ApiSettingsScreen"

const mockNavigation = { navigate: jest.fn(), setOptions: jest.fn(), goBack: jest.fn(), setParams: jest.fn() }

describe("ApiSettingsScreen", () => {
  beforeEach(() => {
    jest.clearAllMocks()
    mockSettings = { ...DEFAULT_SETTINGS }
  })

  function renderScreen(settingsOverride?: Partial<Settings>) {
    if (settingsOverride) {
      mockSettings = { ...DEFAULT_SETTINGS, ...settingsOverride }
    }
    return render(<ApiSettingsScreen navigation={mockNavigation as any} route={{ params: {} } as any} />)
  }

  /** The picker screen hands its choice back through the route, which is the only way in now. */
  function renderWithTemplate(template: string, settingsOverride?: Partial<Settings>) {
    if (settingsOverride) {
      mockSettings = { ...DEFAULT_SETTINGS, ...settingsOverride }
    }
    return render(<ApiSettingsScreen navigation={mockNavigation as any} route={{ params: { template } } as any} />)
  }

  describe("template switching", () => {
    it("names the current template on a row instead of listing eight chips", () => {
      const { getByTestId, getByText } = renderWithTemplate("dawarich")

      expect(getByTestId("nav-backend-template")).toBeTruthy()
      expect(getByText("Dawarich")).toBeTruthy()
      expect(getByText("OwnTracks-compatible format for Dawarich")).toBeTruthy()
    })

    it("shows the endpoint Dawarich expects, since its two modes post to different paths", () => {
      const { getByText } = renderWithTemplate("dawarich")

      expect(getByText(`Endpoint: ${API_TEMPLATES.dawarich.endpointExample}`)).toBeTruthy()
    })

    it("says what each mapped field carries, so a self-hoster can match it to the server's names", () => {
      const { getByText } = renderScreen()

      expect(getByText("Latitude coordinate")).toBeTruthy()
      expect(getByText("Direction of travel (0-360°)")).toBeTruthy()
    })

    it("opens the picker rather than switching in place", () => {
      const { getByTestId } = renderScreen()

      fireEvent.press(getByTestId("nav-backend-template"))

      expect(mockNavigation.navigate).toHaveBeenCalledWith("Backend Template", { selected: "custom" })
    })

    it("selecting Dawarich template applies its field map", () => {
      const { getByDisplayValue } = renderWithTemplate("dawarich")

      // Dawarich uses "cog" for bearing
      expect(getByDisplayValue("cog")).toBeTruthy()
      // Standard fields remain the same
      expect(getByDisplayValue("lat")).toBeTruthy()
      expect(getByDisplayValue("lon")).toBeTruthy()
    })

    it("selecting OwnTracks template applies its custom fields", () => {
      const { getByDisplayValue } = renderWithTemplate("owntracks")

      // OwnTracks has _type and tid custom fields
      expect(getByDisplayValue("_type")).toBeTruthy()
      expect(getByDisplayValue("location")).toBeTruthy()
      expect(getByDisplayValue("tid")).toBeTruthy()
      expect(getByDisplayValue("AA")).toBeTruthy()
    })

    it("selecting PhoneTrack template applies its unique field names", () => {
      const { getByDisplayValue } = renderWithTemplate("phonetrack")

      // PhoneTrack uses different field names
      expect(getByDisplayValue("speed")).toBeTruthy() // vel -> speed
      expect(getByDisplayValue("bat")).toBeTruthy() // batt -> bat
      expect(getByDisplayValue("timestamp")).toBeTruthy() // tst -> timestamp
      expect(getByDisplayValue("bearing")).toBeTruthy() // bear -> bearing
    })

    it("switching template triggers immediate save", () => {
      renderWithTemplate("traccar")

      expect(mockImmediateSaveAndRestart).toHaveBeenCalled()
    })

    it("switching back to Custom preserves current field map", () => {
      const { getByDisplayValue, rerender } = renderWithTemplate("phonetrack")
      expect(getByDisplayValue("speed")).toBeTruthy()

      // Switch to Custom - field map stays as PhoneTrack's
      rerender(
        <ApiSettingsScreen navigation={mockNavigation as any} route={{ params: { template: "custom" } } as any} />
      )
      expect(getByDisplayValue("speed")).toBeTruthy()
    })

    it("editing a field auto-switches template to Custom", () => {
      const { getByText, getByDisplayValue, queryByText } = renderScreen({
        apiTemplate: "dawarich",
        fieldMap: API_TEMPLATES.dawarich.fieldMap,
        customFields: API_TEMPLATES.dawarich.customFields
      })

      // Verify we start on Dawarich (description visible)
      expect(getByText("OwnTracks-compatible format for Dawarich")).toBeTruthy()

      // Edit the "cog" field (bear) to something else
      const cogInput = getByDisplayValue("cog")
      fireEvent.changeText(cogInput, "heading")

      // Template description should disappear (switched to Custom)
      expect(queryByText("OwnTracks-compatible format for Dawarich")).toBeNull()
      expect(getByText("Your own field names, mapped by hand")).toBeTruthy()
    })
  })

  describe("HTTP method switching", () => {
    it("renders POST and GET options inline", () => {
      const { getAllByText, getByText } = renderScreen()

      // ChipGroup renders both options inline (no picker to open)
      expect(getAllByText(/POST/).length).toBeGreaterThan(0)
      expect(getByText(/GET/)).toBeTruthy()
    })

    it("states what each method does without one being picked, which the chips could not", () => {
      const { getByText } = renderScreen()

      expect(getByText("Sends the fields as a JSON body")).toBeTruthy()
      expect(getByText("Sends the fields as URL query parameters")).toBeTruthy()
    })

    it("switching method triggers immediate save", () => {
      const { getByText } = renderScreen()

      fireEvent.press(getByText(/^GET$/))

      expect(mockImmediateSaveAndRestart).toHaveBeenCalled()
    })

    it("calls the example a request under GET, because a GET carries no payload", () => {
      const { getByText, getByTestId } = renderScreen()

      expect(getByText("Example payload")).toBeTruthy()

      fireEvent.press(getByTestId("http-method-get"))

      expect(getByText("Example request")).toBeTruthy()
    })
  })

  describe("field reset", () => {
    it("shows Modified badge when a field differs from template default", () => {
      const { getByText, getByDisplayValue } = renderScreen()

      // Change the lat field
      const latInput = getByDisplayValue("lat")
      fireEvent.changeText(latInput, "latitude")

      expect(getByText("Modified")).toBeTruthy()
    })

    it("offers Reset all as a button once a field is modified", () => {
      // The heading's action was a bare Pressable, so a screen reader announced the words with
      // no role and nothing said it was pressable.
      const { getByRole, getByDisplayValue } = renderScreen()

      const latInput = getByDisplayValue("lat")
      fireEvent.changeText(latInput, "latitude")

      expect(getByRole("button", { name: "Reset all" })).toBeTruthy()
    })
  })

  describe("duplicate field warning", () => {
    it("shows warning when duplicate field names exist", () => {
      const { getByDisplayValue, getByText } = renderScreen()

      // Change lat field to "lon" (same as the lon field)
      const latInput = getByDisplayValue("lat")
      fireEvent.changeText(latInput, "lon")

      expect(getByText(/Duplicate field names:/)).toBeTruthy()
    })

    it("does not show warning when all field names are unique", () => {
      const { queryByText } = renderScreen()

      expect(queryByText(/Duplicate field names:/)).toBeNull()
    })
  })

  describe("empty field warning", () => {
    it("says on the field why nothing is saved and drops the save of its last letters", () => {
      const { getByTestId, getByText } = renderScreen()

      fireEvent.changeText(getByTestId("field-lat"), "l")
      expect(mockCancelDebouncedSave).not.toHaveBeenCalled()
      mockDebouncedSaveAndRestart.mockClear()
      fireEvent.changeText(getByTestId("field-lat"), "")

      expect(getByText("Enter a name to save changes.")).toBeTruthy()
      expect(mockDebouncedSaveAndRestart).not.toHaveBeenCalled()
      expect(mockCancelDebouncedSave).toHaveBeenCalledTimes(1)
    })

    it("goes away once the field has a name again", () => {
      const { getByTestId, queryByText } = renderScreen()

      fireEvent.changeText(getByTestId("field-lat"), "")
      fireEvent.changeText(getByTestId("field-lat"), "latitude")

      expect(queryByText("Enter a name to save changes.")).toBeNull()
      expect(mockDebouncedSaveAndRestart).toHaveBeenCalledTimes(1)
    })
  })

  describe("copy payload", () => {
    it("offers the payload copy as a button, in sentence case", () => {
      // A bare Pressable with no role: TalkBack announced the word and nothing else. COPY was
      // also the last caps label left after the sentence-case sweep.
      const { getByRole } = renderScreen()

      expect(getByRole("button", { name: "Copy" })).toBeTruthy()
    })
  })

  describe("dawarich mode", () => {
    it("says on the row itself why batch cannot be picked, rather than in a line under the group", () => {
      const { getByText } = renderWithTemplate("dawarich", { syncInterval: 0 })

      expect(getByText("Needs a sync interval above Instant")).toBeTruthy()
    })

    it("names the other blocker when the method is the thing in the way", () => {
      const { getByTestId } = renderWithTemplate("dawarich", { syncInterval: 300 })

      fireEvent.press(getByTestId("http-method-get"))

      expect(within(getByTestId("dawarich-mode-batch")).getByText("Needs the POST method, not GET")).toBeTruthy()
    })

    it("marks the blocked option disabled instead of only dimming it", () => {
      const { getByTestId } = renderWithTemplate("dawarich", { syncInterval: 0 })

      expect(getByTestId("dawarich-mode-batch").props.accessibilityState.disabled).toBe(true)
    })
  })

  describe("current geofences", () => {
    it("is off until the user turns it on, since a server may not expect the field", () => {
      const { getByTestId, queryByText } = renderScreen()

      expect(getByTestId("inregions-toggle").props.accessibilityState.checked).toBe(false)
      expect(queryByText(/inregions": \[/)).toBeNull()
    })

    it("saves the switch together with the rest of the request format", async () => {
      const { getByTestId } = renderScreen()

      fireEvent.press(getByTestId("inregions-toggle"))

      expect(mockImmediateSaveAndRestart).toHaveBeenCalledTimes(1)
      await mockImmediateSaveAndRestart.mock.calls[0][0]()
      expect(mockSetSettings).toHaveBeenCalledWith(
        expect.objectContaining({ sendInRegions: true, fieldMap: DEFAULT_SETTINGS.fieldMap })
      )
    })

    it("shows inregions in the example body once it is on", () => {
      const { getByTestId, getByText } = renderScreen()

      fireEvent.press(getByTestId("inregions-toggle"))

      expect(getByText(/"inregions": \["Home"\]/)).toBeTruthy()
    })

    it("puts inregions on the Overland feature, where the batch carries per-point fields", () => {
      const { getByText } = renderWithTemplate("overland", { sendInRegions: true })

      expect(getByText(/"properties": \{[\s\S]*"inregions": \[\s*"Home"\s*\]/)).toBeTruthy()
    })

    it("carries the switch into later edits, so a field change does not turn it off", () => {
      const { getByTestId, getByDisplayValue } = renderScreen({ sendInRegions: true })

      fireEvent.changeText(getByDisplayValue("lat"), "latitude")

      const [save] = mockDebouncedSaveAndRestart.mock.calls[0]
      save()
      expect(mockSetSettings).toHaveBeenCalledWith(expect.objectContaining({ sendInRegions: true }))
      expect(getByTestId("inregions-toggle").props.accessibilityState.checked).toBe(true)
    })

    it("is blocked under GET and says why on its own row", () => {
      const { getByTestId, getAllByText } = renderScreen({ httpMethod: "GET", sendInRegions: true })

      expect(getByTestId("inregions-toggle").props.accessibilityState).toEqual({ checked: false, disabled: true })
      // Both geofence rows carry the reason, each under its own switch
      expect(getAllByText("Needs the POST method, not GET")).toHaveLength(2)
    })

    it("is blocked for Traccar JSON, which has no field for it", () => {
      const { getByTestId, getAllByText } = renderWithTemplate("traccar")
      fireEvent.press(getByTestId("http-method-post"))

      expect(getByTestId("inregions-toggle").props.accessibilityState.disabled).toBe(true)
      expect(getByTestId("transitions-toggle").props.accessibilityState.disabled).toBe(true)
      expect(getAllByText("The Traccar format has no field for it")).toHaveLength(2)
    })
  })

  describe("enter and leave events", () => {
    it("is off until the user turns it on, since a server may store an event as a point", () => {
      const { getByTestId } = renderScreen()

      expect(getByTestId("transitions-toggle").props.accessibilityState.checked).toBe(false)
    })

    it("saves its own key and leaves current geofences as they were", async () => {
      const { getByTestId } = renderScreen()

      fireEvent.press(getByTestId("transitions-toggle"))

      await mockImmediateSaveAndRestart.mock.calls[0][0]()
      expect(mockSetSettings).toHaveBeenCalledWith(
        expect.objectContaining({ sendTransitions: true, sendInRegions: false })
      )
    })

    it("is blocked under GET, which has no shape for an event", () => {
      const { getByTestId } = renderScreen({ httpMethod: "GET", sendTransitions: true })

      expect(getByTestId("transitions-toggle").props.accessibilityState).toEqual({ checked: false, disabled: true })
    })
  })
})
