import React from "react"
import i18next from "i18next"
import { act, render, fireEvent, waitFor } from "@testing-library/react-native"

// --- Mocks ---

const mockSetPreference = jest.fn()
const mockSetWallpaperColors = jest.fn()
const theme = { wallpaperColors: false, wallpaperColorsAvailable: true, wallpaperPaletteReady: true }

jest.mock("../../hooks/useTheme", () => ({
  useTheme: () => ({
    mode: "light",
    preference: "system",
    setPreference: mockSetPreference,
    wallpaperColors: theme.wallpaperColors,
    setWallpaperColors: mockSetWallpaperColors,
    wallpaperColorsAvailable: theme.wallpaperColorsAvailable,
    wallpaperPaletteReady: theme.wallpaperPaletteReady,
    colors: require("@colota/shared").lightColors
  })
}))

jest.mock("@react-navigation/native", () => ({
  useFocusEffect: (cb: () => (() => void) | void) => {
    const R = require("react")
    R.useEffect(() => {
      const cleanup = cb()
      return typeof cleanup === "function" ? cleanup : undefined
    }, [cb])
  }
}))

const mockGetAppLanguage = jest.fn().mockResolvedValue({ picked: "", effective: "de-DE" })
const mockSaveSetting = jest.fn().mockResolvedValue(undefined)
const mockGetSetting = jest.fn().mockResolvedValue(null)
const mockGetTimeFormat = jest.fn(() => "24h")
const mockIsValidEndpointProtocol = jest.fn().mockResolvedValue(true)

jest.mock("../../services/NativeLocationService", () => ({
  __esModule: true,
  default: {
    saveSetting: (key: string, value: string) => mockSaveSetting(key, value),
    getSetting: (key: string) => mockGetSetting(key),
    isValidEndpointProtocol: (url: string) => mockIsValidEndpointProtocol(url),
    getBuildConfig: () => ({ APP_LANGUAGE: "en-GB" }),
    getAppLanguage: () => mockGetAppLanguage()
  }
}))

jest.mock("../../utils/geo", () => ({
  ...jest.requireActual("../../utils/geo"),
  getUnitSystem: () => "metric",
  getTimeFormat: () => mockGetTimeFormat(),
  loadDisplayPreferences: jest.fn().mockResolvedValue(undefined)
}))

jest.mock("../../components", () => {
  const R = require("react")
  const { View, Text } = require("react-native")
  return {
    ListItem: require("../../testing/componentStubs").ListItemStub,
    TextField: require("../../testing/componentStubs").TextFieldStub,
    ChipGroup: function (props: any) {
      const RN = require("react-native")
      return R.createElement(
        View,
        null,
        props.options.map(function (o: any) {
          return R.createElement(
            RN.Pressable,
            { key: o.value, testID: o.testID, onPress: () => props.onSelect(o.value) },
            R.createElement(Text, null, o.label)
          )
        })
      )
    },
    Button: function (props: any) {
      return require("react").createElement(
        require("react-native").Pressable,
        { testID: props.testID, onPress: props.onPress, disabled: props.disabled, accessibilityRole: "button" },
        require("react").createElement(require("react-native").Text, null, props.title)
      )
    },
    Toggle: function (props: any) {
      return require("react").createElement(require("react-native").Pressable, {
        testID: props.testID,
        accessibilityLabel: props.accessibilityLabel,
        disabled: props.disabled,
        accessibilityState: { disabled: !!props.disabled },
        onPress: () => props.onValueChange(!props.value)
      })
    },
    FieldMessage: ({ children, variant }: any) =>
      R.createElement(Text, { accessibilityValue: { text: variant ?? "info" } }, children),
    Container: ({ children }: any) => R.createElement(View, null, children),
    Card: ({ children }: any) => R.createElement(View, null, children),
    Divider: () => R.createElement(View, null),
    SettingRow: ({ label, hint, children }: any) =>
      R.createElement(
        View,
        null,
        R.createElement(Text, null, label),
        hint ? R.createElement(Text, null, hint) : null,
        children
      )
  }
})

import { AppearanceScreen } from "../AppearanceScreen"

const mockNavigation = { navigate: jest.fn() } as any

/** Renders and lets the mount reads land, so no state update arrives after the test ends. */
const renderLoaded = async () => {
  const view = render(<AppearanceScreen navigation={mockNavigation} />)
  await act(async () => {})
  return view
}

describe("AppearanceScreen", () => {
  afterEach(() => i18next.changeLanguage("en"))

  beforeEach(() => {
    jest.clearAllMocks()
    mockGetTimeFormat.mockReturnValue("24h")
    theme.wallpaperColors = false
    theme.wallpaperColorsAvailable = true
    theme.wallpaperPaletteReady = true
    mockGetSetting.mockResolvedValue(null)
  })

  it("renders theme, units and time format rows", async () => {
    const { getByText, getByTestId } = await renderLoaded()

    expect(getByText("Theme")).toBeTruthy()
    expect(getByText("Units")).toBeTruthy()
    expect(getByText("Time format")).toBeTruthy()
    expect(getByTestId("theme-system")).toBeTruthy()
  })

  it("shows unit system chips with Metric and Imperial", async () => {
    const { getByText } = await renderLoaded()

    expect(getByText("Metric")).toBeTruthy()
    expect(getByText("Imperial")).toBeTruthy()
  })

  it("shows the clock of a language picked while the screen stays open", async () => {
    const { clockSample } = require("../../utils/appearance")
    const { getByText } = await renderLoaded()
    expect(getByText(clockSample("24h"))).toBeTruthy()

    mockGetTimeFormat.mockReturnValue("12h")
    await act(async () => {
      await i18next.changeLanguage("ko")
    })

    expect(getByText(clockSample("12h"))).toBeTruthy()
  })

  it("goes back to the clock in use when the pick can't be saved", async () => {
    const { clockSample } = require("../../utils/appearance")
    const { getByText, getByTestId } = await renderLoaded()
    mockSaveSetting.mockRejectedValueOnce(new Error("disk full"))

    fireEvent.press(getByTestId("time-format-12h"))
    expect(getByText(clockSample("12h"))).toBeTruthy()

    await waitFor(() => expect(getByText(clockSample("24h"))).toBeTruthy())
  })

  it("shows time format chips with 24h and 12h", async () => {
    const { getByText } = await renderLoaded()

    expect(getByText("24h")).toBeTruthy()
    expect(getByText("12h")).toBeTruthy()
  })

  it("saves unit system when chip is pressed", async () => {
    const { getByText } = await renderLoaded()

    fireEvent.press(getByText("Imperial"))

    await waitFor(() => {
      expect(mockSaveSetting).toHaveBeenCalledWith("unitSystem", "imperial")
    })
  })

  it("saves time format when chip is pressed", async () => {
    const { getByText } = await renderLoaded()

    fireEvent.press(getByText("12h"))

    await waitFor(() => {
      expect(mockSaveSetting).toHaveBeenCalledWith("timeFormat", "12h")
    })
  })

  it("offers system alongside light and dark, which a toggle could not", async () => {
    const { getByTestId } = await renderLoaded()

    expect(getByTestId("theme-system")).toBeTruthy()
    expect(getByTestId("theme-light")).toBeTruthy()
    expect(getByTestId("theme-dark")).toBeTruthy()
  })

  it("records the picked mode rather than flipping the current one", async () => {
    const { getByTestId } = await renderLoaded()

    fireEvent.press(getByTestId("theme-dark"))

    expect(mockSetPreference).toHaveBeenCalledWith("dark")
  })

  it("keeps the wallpaper palette out of the mode chips, which answer a different question", async () => {
    const { getByTestId, queryByTestId } = await renderLoaded()

    expect(getByTestId("wallpaper-colors-toggle")).toBeTruthy()
    expect(queryByTestId("theme-wallpaper")).toBeNull()
  })

  it("hides the wallpaper row where the platform has no palette, rather than disabling it", async () => {
    theme.wallpaperColorsAvailable = false

    const { queryByTestId } = await renderLoaded()

    expect(queryByTestId("wallpaper-colors-toggle")).toBeNull()
  })

  // A failed read must not hide the only control that turns the setting off.
  it("keeps the wallpaper row when the palette read has not landed, and disables it", async () => {
    theme.wallpaperPaletteReady = false

    const { getByTestId } = await renderLoaded()

    expect(getByTestId("wallpaper-colors-toggle").props.accessibilityState.disabled).toBe(true)
  })

  it("hands the wallpaper choice to the theme, which owns the palette", async () => {
    const { getByTestId } = await renderLoaded()

    fireEvent.press(getByTestId("wallpaper-colors-toggle"))

    expect(mockSetWallpaperColors).toHaveBeenCalledWith(true)
  })

  it("puts the units the choice produces under the label", async () => {
    const { getByText, queryByText } = await renderLoaded()

    expect(getByText("km · km/h · m")).toBeTruthy()

    fireEvent.press(getByText("Imperial"))

    await waitFor(() => expect(getByText("mi · mph · ft")).toBeTruthy())
    expect(queryByText("km · km/h · m")).toBeNull()
  })

  it("puts a clock in the chosen format under the time format label", async () => {
    const { getByText } = await renderLoaded()
    const { clockSample } = require("../../utils/appearance")

    expect(getByText(clockSample("24h"))).toBeTruthy()

    fireEvent.press(getByText("12h"))

    await waitFor(() => expect(getByText(clockSample("12h"))).toBeTruthy())
  })

  it("names the host serving tiles rather than describing the setting", async () => {
    const { findByText } = await renderLoaded()

    expect(await findByText("maps.mxd.codes")).toBeTruthy()
  })

  it("names both hosts when the two styles come from different servers", async () => {
    mockGetSetting.mockImplementation((key: string) =>
      Promise.resolve(key === "mapStyleUrlLight" ? "https://a.example.org/l.json" : "https://b.example.org/d.json")
    )

    const { findByText } = await renderLoaded()

    expect(await findByText("a.example.org · b.example.org")).toBeTruthy()
  })

  it("toggles the map tile server panel when pressed", async () => {
    const { getByTestId, queryByTestId } = await renderLoaded()

    expect(queryByTestId("map-style-url-light")).toBeNull()

    fireEvent.press(getByTestId("map-tile-server-toggle"))

    expect(queryByTestId("map-style-url-light")).toBeTruthy()
    expect(queryByTestId("map-style-url-dark")).toBeTruthy()
  })

  // A stored typo blanks every map, and only the reset undoes it.
  it("refuses a URL that is not one, and saves nothing", async () => {
    const { getByTestId, findByText } = await renderLoaded()
    fireEvent.press(getByTestId("map-tile-server-toggle"))

    fireEvent.changeText(getByTestId("map-style-url-light"), "htps://tiles.example.org")
    fireEvent(getByTestId("map-style-url-light"), "blur")

    expect(await findByText("Starts with http:// or https:// and names a host.")).toBeTruthy()
    expect(mockSaveSetting).not.toHaveBeenCalledWith("mapStyleUrlLight", expect.anything())
  })

  it("refuses plain http to a public host, and saves nothing", async () => {
    mockIsValidEndpointProtocol.mockResolvedValueOnce(false)
    const { getByTestId, findByText } = await renderLoaded()
    fireEvent.press(getByTestId("map-tile-server-toggle"))
    fireEvent.changeText(getByTestId("map-style-url-light"), "http://tiles.example.org/light.json")
    fireEvent(getByTestId("map-style-url-light"), "blur")

    expect(await findByText("http is refused for a public host. Use https.")).toBeTruthy()
    expect(mockIsValidEndpointProtocol).toHaveBeenCalledWith("http://tiles.example.org/light.json")
    expect(mockSaveSetting).not.toHaveBeenCalledWith("mapStyleUrlLight", expect.anything())
  })

  it("drops an address whose check comes back after a newer one was entered", async () => {
    let answerFirst: (allowed: boolean) => void = () => {}
    mockIsValidEndpointProtocol.mockReturnValueOnce(new Promise<boolean>((resolve) => (answerFirst = resolve)))
    const { getByTestId } = await renderLoaded()
    fireEvent.press(getByTestId("map-tile-server-toggle"))
    const field = () => getByTestId("map-style-url-light")
    fireEvent.changeText(field(), "http://slow.example.lan/light.json")
    fireEvent(field(), "blur")
    fireEvent.changeText(field(), "https://tiles.example.org/light.json")
    fireEvent(field(), "blur")
    await waitFor(() =>
      expect(mockSaveSetting).toHaveBeenCalledWith("mapStyleUrlLight", "https://tiles.example.org/light.json")
    )
    await act(async () => answerFirst(true))

    expect(mockSaveSetting).not.toHaveBeenCalledWith("mapStyleUrlLight", "http://slow.example.lan/light.json")
  })

  it("keeps a reset that came while an address was still being checked", async () => {
    mockGetSetting.mockResolvedValue("https://tiles.example.org/light.json")
    let answer: (allowed: boolean) => void = () => {}
    mockIsValidEndpointProtocol.mockReturnValueOnce(new Promise<boolean>((resolve) => (answer = resolve)))
    const { getByTestId } = await renderLoaded()
    fireEvent.press(getByTestId("map-tile-server-toggle"))
    fireEvent.changeText(getByTestId("map-style-url-light"), "http://slow.example.lan/light.json")
    fireEvent(getByTestId("map-style-url-light"), "blur")
    fireEvent.press(getByTestId("map-style-reset-btn"))
    await act(async () => answer(true))

    expect(mockSaveSetting).toHaveBeenCalledWith("mapStyleUrlLight", "")
    expect(mockSaveSetting).not.toHaveBeenCalledWith("mapStyleUrlLight", "http://slow.example.lan/light.json")
  })

  it("shows the default host after a reset that came while an address was being saved", async () => {
    mockGetSetting.mockResolvedValue("https://tiles.example.org/light.json")
    let saved: () => void = () => {}
    const { getByTestId, getByText } = await renderLoaded()
    fireEvent.press(getByTestId("map-tile-server-toggle"))
    mockSaveSetting.mockReturnValueOnce(new Promise<void>((resolve) => (saved = resolve)))
    fireEvent.changeText(getByTestId("map-style-url-light"), "https://new.example.org/light.json")
    await act(async () => {
      fireEvent(getByTestId("map-style-url-light"), "blur")
    })
    expect(mockSaveSetting).toHaveBeenCalledWith("mapStyleUrlLight", "https://new.example.org/light.json")
    fireEvent.press(getByTestId("map-style-reset-btn"))
    await act(async () => saved())

    expect(getByText("maps.mxd.codes")).toBeTruthy()
  })

  it("stores an emptied field while the address before it is still being saved", async () => {
    let saved: () => void = () => {}
    const { getByTestId } = await renderLoaded()
    fireEvent.press(getByTestId("map-tile-server-toggle"))
    const field = () => getByTestId("map-style-url-light")
    mockSaveSetting.mockReturnValueOnce(new Promise<void>((resolve) => (saved = resolve)))
    fireEvent.changeText(field(), "https://tiles.example.org/light.json")
    await act(async () => {
      fireEvent(field(), "blur")
    })
    fireEvent.changeText(field(), "")
    await act(async () => {
      fireEvent(field(), "blur")
    })
    await act(async () => saved())

    expect(mockSaveSetting).toHaveBeenLastCalledWith("mapStyleUrlLight", "")
  })

  it("saves the same address again after its write failed", async () => {
    const { getByTestId, getByText } = await renderLoaded()
    fireEvent.press(getByTestId("map-tile-server-toggle"))
    mockSaveSetting.mockRejectedValueOnce(new Error("disk full"))
    fireEvent.changeText(getByTestId("map-style-url-light"), "https://tiles.example.org/light.json")
    const leaveField = () =>
      act(async () => {
        fireEvent(getByTestId("map-style-url-light"), "blur")
      })
    await leaveField()
    expect(getByText("maps.mxd.codes")).toBeTruthy()
    await leaveField()

    expect(mockSaveSetting).toHaveBeenCalledTimes(2)
  })

  it("clears the error once the stored address is back in the field", async () => {
    mockGetSetting.mockResolvedValue("https://tiles.example.org/light.json")
    const { getByTestId, queryByText } = await renderLoaded()
    fireEvent.press(getByTestId("map-tile-server-toggle"))
    const enter = async (text: string) => {
      fireEvent.changeText(getByTestId("map-style-url-light"), text)
      await act(async () => {
        fireEvent(getByTestId("map-style-url-light"), "blur")
      })
    }
    const error = "Starts with http:// or https:// and names a host."
    await enter("htps://tiles.example.org")
    expect(queryByText(error)).toBeTruthy()
    await enter("https://tiles.example.org/light.json")

    expect(queryByText(error)).toBeNull()
  })

  it("does not check a stored address again when its field is left unchanged", async () => {
    mockGetSetting.mockResolvedValue("http://nas.example.lan/light.json")
    const { getByTestId } = await renderLoaded()
    fireEvent.press(getByTestId("map-tile-server-toggle"))
    await act(async () => {
      fireEvent(getByTestId("map-style-url-light"), "blur")
    })

    expect(mockIsValidEndpointProtocol).not.toHaveBeenCalled()
  })

  it("saves a good URL and moves the host on the row", async () => {
    const { getByTestId, findByText } = await renderLoaded()
    fireEvent.press(getByTestId("map-tile-server-toggle"))

    fireEvent.changeText(getByTestId("map-style-url-light"), "https://tiles.example.org/light.json")
    fireEvent(getByTestId("map-style-url-light"), "blur")

    await waitFor(() =>
      expect(mockSaveSetting).toHaveBeenCalledWith("mapStyleUrlLight", "https://tiles.example.org/light.json")
    )
    expect(await findByText(/tiles\.example\.org/)).toBeTruthy()
  })

  it("accepts an emptied field as a return to the default", async () => {
    mockGetSetting.mockResolvedValue("https://tiles.example.org/light.json")
    const { getByTestId } = await renderLoaded()
    fireEvent.press(getByTestId("map-tile-server-toggle"))

    fireEvent.changeText(getByTestId("map-style-url-light"), "")
    fireEvent(getByTestId("map-style-url-light"), "blur")

    await waitFor(() => expect(mockSaveSetting).toHaveBeenCalledWith("mapStyleUrlLight", ""))
  })

  it("offers the reset only once something custom is stored", async () => {
    const { getByTestId, queryByTestId } = await renderLoaded()
    fireEvent.press(getByTestId("map-tile-server-toggle"))

    expect(queryByTestId("map-style-reset-btn")).toBeNull()

    mockGetSetting.mockResolvedValue("https://tiles.example.org/light.json")
    const custom = await renderLoaded()
    fireEvent.press(custom.getByTestId("map-tile-server-toggle"))

    await waitFor(() => expect(custom.getByTestId("map-style-reset-btn")).toBeTruthy())
  })

  it("opens the Language screen from a row that names the current choice", async () => {
    const { getByTestId, findByText } = await renderLoaded()

    expect(await findByText("System default")).toBeTruthy()
    fireEvent.press(getByTestId("nav-language"))
    expect(mockNavigation.navigate).toHaveBeenCalledWith("Language")
  })

  // Android's App languages page changes the choice while Colota sits in the background.
  it("re-reads the language row when the app comes back to the foreground", async () => {
    const { AppState } = require("react-native")
    const { findByText } = await renderLoaded()
    expect(await findByText("System default")).toBeTruthy()

    mockGetAppLanguage.mockResolvedValueOnce({ picked: "en", effective: "en" })
    const onChange = (AppState.addEventListener as jest.Mock).mock.calls.at(-1)[1]
    await act(async () => onChange("active"))

    expect(await findByText("English")).toBeTruthy()
  })
})
