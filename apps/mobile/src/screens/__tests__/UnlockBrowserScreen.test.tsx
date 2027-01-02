import React from "react"
import { BackHandler } from "react-native"
import { act, fireEvent, render, waitFor, within } from "@testing-library/react-native"
import { lightColors } from "@colota/shared"
import en from "../../i18n/locales/en.json"
import { UnlockBrowserScreen } from "../UnlockBrowserScreen"

jest.mock("../../hooks/useTheme", () => ({
  useTheme: () => ({ colors: require("@colota/shared").lightColors })
}))

const mockGetServer = jest.fn()
const mockHasAccount = jest.fn()
const mockReadUnlockRequest = jest.fn()
const mockUnlockBrowser = jest.fn()
jest.mock("../../services/ColotaServerService", () => ({
  __esModule: true,
  default: {
    getServer: () => mockGetServer(),
    hasAccount: () => mockHasAccount(),
    readUnlockRequest: (id: string) => mockReadUnlockRequest(id),
    unlockBrowser: (id: string, key: string, title: string) => mockUnlockBrowser(id, key, title)
  }
}))

jest.mock("../../components", () => {
  const R = require("react")
  const { View, Text, Pressable } = require("react-native")
  return {
    ScreenLoading: () => null,
    Container: ({ children }: any) => R.createElement(View, null, children),
    Card: ({ children }: any) => R.createElement(View, null, children),
    Divider: () => R.createElement(View, null),
    Description: ({ children }: any) => R.createElement(Text, null, children),
    FieldMessage: ({ children, variant }: any) => R.createElement(Text, { variant }, children),
    StateLine: ({ icon, iconColor, label, caption, testID }: any) =>
      R.createElement(
        View,
        { testID, glyph: icon?.displayName, iconColor, caption },
        R.createElement(Text, null, label),
        caption ? R.createElement(Text, null, caption) : null
      ),
    Button: (props: any) =>
      R.createElement(
        Pressable,
        { testID: props.testID, onPress: props.onPress, disabled: props.disabled },
        R.createElement(Text, null, props.title)
      )
  }
})

const ID = "3b9f6c1e-7a24-4d58-9c0b-5e1f2a6d8c47"
const KEY = "DvgmM18V0Yg2X7lSI5lIGIhmaXJTCxU_KjIdm8ChoIc"
const mockNavigation = { popTo: jest.fn() }

function renderScreen(params: Record<string, string> | undefined = { id: ID, key: KEY }) {
  return render(<UnlockBrowserScreen navigation={mockNavigation as any} route={{ params } as any} />)
}

describe("UnlockBrowserScreen", () => {
  beforeEach(() => {
    jest.clearAllMocks()
    mockGetServer.mockResolvedValue("https://colota.example")
    mockHasAccount.mockResolvedValue(true)
    mockReadUnlockRequest.mockResolvedValue("Firefox on Linux")
    mockUnlockBrowser.mockResolvedValue(undefined)
  })

  it("names the browser and warns before anything is sent, since any page can open the link", async () => {
    const screen = renderScreen()

    await waitFor(() => expect(screen.getByTestId("unlock-request")).toBeTruthy())
    const request = within(screen.getByTestId("unlock-request"))
    expect(request.getByText("Firefox on Linux")).toBeTruthy()
    expect(request.getByText(en["unlockBrowser.ask"])).toBeTruthy()
    expect(screen.getByText(en["unlockBrowser.warning"]).props.variant).toBe("warning")
    expect(mockReadUnlockRequest).toHaveBeenCalledWith(ID)
    expect(mockUnlockBrowser).not.toHaveBeenCalled()
  })

  it("still asks when the browser didn't give its name", async () => {
    mockReadUnlockRequest.mockResolvedValue(null)
    const screen = renderScreen()

    await waitFor(() => expect(screen.getByTestId("unlock-request")).toBeTruthy())
    expect(within(screen.getByTestId("unlock-request")).getByText(en["unlockBrowser.unnamed"])).toBeTruthy()
  })

  it("unlocks behind the screen lock and says it's done", async () => {
    const screen = renderScreen()
    await waitFor(() => screen.getByTestId("unlock-btn"))

    await act(async () => fireEvent.press(screen.getByTestId("unlock-btn")))

    expect(mockUnlockBrowser).toHaveBeenCalledWith(ID, KEY, en["colotaServer.unlock"])
    expect(screen.getByText(en["unlockBrowser.done"])).toBeTruthy()
  })

  // The browser waits for its owner to come back, so the app steps aside and is on the Dashboard when next opened.
  it("goes back to the browser on Done and on Cancel", async () => {
    const exitApp = jest.spyOn(BackHandler, "exitApp").mockImplementation(() => {})
    const cancelled = renderScreen()
    await waitFor(() => cancelled.getByTestId("cancel-btn"))
    fireEvent.press(cancelled.getByTestId("cancel-btn"))
    expect(exitApp).toHaveBeenCalledTimes(1)
    expect(mockUnlockBrowser).not.toHaveBeenCalled()
    cancelled.unmount()

    const done = renderScreen()
    await waitFor(() => done.getByTestId("unlock-btn"))
    await act(async () => fireEvent.press(done.getByTestId("unlock-btn")))
    expect(exitApp).toHaveBeenCalledTimes(1)
    fireEvent.press(done.getByTestId("close-btn"))
    expect(exitApp).toHaveBeenCalledTimes(2)
    expect(mockNavigation.popTo.mock.calls).toEqual([["Dashboard"], ["Dashboard"]])
  })

  // The key is on its way by then, so leaving would look like a stop that it isn't.
  it("takes no Cancel while the browser is being unlocked", async () => {
    const exitApp = jest.spyOn(BackHandler, "exitApp").mockImplementation(() => {})
    let answered = () => {}
    mockUnlockBrowser.mockReturnValue(new Promise<void>((resolve) => (answered = resolve)))
    const screen = renderScreen()
    await waitFor(() => screen.getByTestId("unlock-btn"))

    fireEvent.press(screen.getByTestId("unlock-btn"))
    fireEvent.press(screen.getByTestId("cancel-btn"))
    expect(exitApp).not.toHaveBeenCalled()

    await act(async () => answered())
    expect(screen.getByText(en["unlockBrowser.done"])).toBeTruthy()
  })

  // Read at a glance, a done and a failed unlock must not differ only in their words.
  it("marks done and failed with their own glyph and colour", async () => {
    const done = renderScreen()
    await waitFor(() => done.getByTestId("unlock-btn"))
    await act(async () => fireEvent.press(done.getByTestId("unlock-btn")))
    expect(done.getByTestId("unlock-result").props).toMatchObject({
      glyph: "CircleCheckBig",
      iconColor: lightColors.success
    })
    done.unmount()

    mockUnlockBrowser.mockRejectedValue({ code: "E_RETRY", message: "0" })
    const failed = renderScreen()
    await waitFor(() => failed.getByTestId("unlock-btn"))
    await act(async () => fireEvent.press(failed.getByTestId("unlock-btn")))
    const result = failed.getByTestId("unlock-result")
    expect(result.props).toMatchObject({ glyph: "CircleAlert", iconColor: lightColors.error })
    expect(within(result).getByText(en["unlockBrowser.failed"])).toBeTruthy()
    expect(within(result).getByText("Firefox on Linux")).toBeTruthy()
    expect(failed.getByText(en["colotaServer.err.offline"])).toBeTruthy()
    expect(failed.getByTestId("retry-btn")).toBeTruthy()
  })

  it("stays ready when the owner cancels the screen lock", async () => {
    mockUnlockBrowser.mockRejectedValue({ code: "E_CANCELLED" })
    const screen = renderScreen()
    await waitFor(() => screen.getByTestId("unlock-btn"))

    await act(async () => fireEvent.press(screen.getByTestId("unlock-btn")))

    expect(screen.getByTestId("unlock-btn")).toBeTruthy()
  })

  // "A browser" under "Couldn't sign in the browser" would claim a request the phone never read.
  it("names no browser when the request was never read", async () => {
    const screen = renderScreen({ id: "../device", key: KEY })

    await waitFor(() => expect(screen.getByText(en["unlockBrowser.err.link"])).toBeTruthy())
    expect(screen.getByTestId("unlock-result").props.caption).toBeUndefined()
    expect(screen.queryByText(en["unlockBrowser.unnamed"])).toBeNull()
  })

  it("keeps the browser's name across Try again, since the same request is read again", async () => {
    mockUnlockBrowser.mockRejectedValue({ code: "E_RETRY", message: "0" })
    const screen = renderScreen()
    await waitFor(() => screen.getByTestId("unlock-btn"))
    await act(async () => fireEvent.press(screen.getByTestId("unlock-btn")))
    expect(screen.getByTestId("unlock-result").props.caption).toBe("Firefox on Linux")

    mockReadUnlockRequest.mockRejectedValueOnce({ code: "E_RETRY", message: "0" })
    await act(async () => fireEvent.press(screen.getByTestId("retry-btn")))

    expect(mockReadUnlockRequest).toHaveBeenCalledTimes(2)
    expect(screen.getByTestId("unlock-result").props.caption).toBe("Firefox on Linux")
  })

  it("names no browser for a second link whose browser gave no name, not the one of the link before", async () => {
    const screen = renderScreen()
    await waitFor(() => expect(screen.getByText("Firefox on Linux")).toBeTruthy())
    mockReadUnlockRequest.mockResolvedValue(null)

    const other = "7c1d2e3f-4a5b-4c6d-8e7f-9a0b1c2d3e4f"
    screen.rerender(
      <UnlockBrowserScreen navigation={mockNavigation as any} route={{ params: { id: other, key: KEY } } as any} />
    )

    await waitFor(() => expect(mockReadUnlockRequest).toHaveBeenLastCalledWith(other))
    await waitFor(() => expect(screen.queryByText("Firefox on Linux")).toBeNull())
    expect(within(screen.getByTestId("unlock-request")).getByText(en["unlockBrowser.unnamed"])).toBeTruthy()
  })

  it("names no browser for a second link that couldn't be read, since the name belongs to the link before", async () => {
    const screen = renderScreen()
    await waitFor(() => expect(screen.getByText("Firefox on Linux")).toBeTruthy())
    mockReadUnlockRequest.mockRejectedValue({ code: "E_REFUSED", message: "404" })

    const other = "7c1d2e3f-4a5b-4c6d-8e7f-9a0b1c2d3e4f"
    screen.rerender(
      <UnlockBrowserScreen navigation={mockNavigation as any} route={{ params: { id: other, key: KEY } } as any} />
    )

    await waitFor(() => expect(mockReadUnlockRequest).toHaveBeenLastCalledWith(other))
    await waitFor(() => expect(screen.getByTestId("unlock-result")).toBeTruthy())
    expect(screen.getByTestId("unlock-result").props.caption).toBeUndefined()
  })

  it("drops an answer for the link before that lands late, so the page never names one browser and unlocks another", async () => {
    let answer: (name: string) => void = () => {}
    mockReadUnlockRequest.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)))
    const screen = renderScreen()
    await waitFor(() => expect(mockReadUnlockRequest).toHaveBeenCalledWith(ID))
    mockReadUnlockRequest.mockRejectedValue({ code: "E_REFUSED", message: "404" })

    screen.rerender(
      <UnlockBrowserScreen
        navigation={mockNavigation as any}
        route={{ params: { id: "7c1d2e3f-4a5b-4c6d-8e7f-9a0b1c2d3e4f", key: KEY } } as any}
      />
    )
    await waitFor(() => expect(screen.getByTestId("unlock-result")).toBeTruthy())
    await act(async () => answer("Firefox on Linux"))

    expect(screen.getByTestId("unlock-result").props.caption).toBeUndefined()
    expect(screen.queryByTestId("unlock-request")).toBeNull()
  })

  it("keeps a second link's request when the unlock of the link before ends late, since only that one was unlocked", async () => {
    let unlocked: () => void = () => {}
    mockUnlockBrowser.mockReturnValueOnce(new Promise<void>((resolve) => (unlocked = resolve)))
    const screen = renderScreen()
    fireEvent.press(await screen.findByTestId("unlock-btn"))
    mockReadUnlockRequest.mockResolvedValue("Chrome on Windows")

    screen.rerender(
      <UnlockBrowserScreen
        navigation={mockNavigation as any}
        route={{ params: { id: "7c1d2e3f-4a5b-4c6d-8e7f-9a0b1c2d3e4f", key: KEY } } as any}
      />
    )
    await waitFor(() => expect(screen.getByText("Chrome on Windows")).toBeTruthy())
    await act(async () => unlocked())

    expect(screen.getByTestId("unlock-request")).toBeTruthy()
    expect(mockUnlockBrowser).toHaveBeenCalledTimes(1)
  })

  it("asks the server nothing for a link that isn't an unlock code", async () => {
    const screen = renderScreen({ id: "../device", key: KEY })

    await waitFor(() => expect(screen.getByText(en["unlockBrowser.err.link"])).toBeTruthy())
    expect(mockGetServer).not.toHaveBeenCalled()
    expect(mockReadUnlockRequest).not.toHaveBeenCalled()
    expect(screen.queryByTestId("retry-btn")).toBeNull()
  })

  it("tells an unpaired phone and one without the account why it can't unlock", async () => {
    mockGetServer.mockResolvedValue(null)
    const unpaired = renderScreen()
    await waitFor(() => expect(unpaired.getByText(en["unlockBrowser.err.notPaired"])).toBeTruthy())
    unpaired.unmount()

    mockGetServer.mockResolvedValue("https://colota.example")
    mockHasAccount.mockResolvedValue(false)
    const noAccount = renderScreen()
    await waitFor(() => expect(noAccount.getByText(en["unlockBrowser.err.noAccount"])).toBeTruthy())
    expect(mockReadUnlockRequest).not.toHaveBeenCalled()
  })

  it("sends the owner back to the browser once the code is gone, since trying it again can't help", async () => {
    mockReadUnlockRequest.mockRejectedValue({ code: "E_REFUSED", message: "404" })
    const screen = renderScreen()

    await waitFor(() => expect(screen.getByText(en["unlockBrowser.err.gone"])).toBeTruthy())
    expect(screen.queryByTestId("retry-btn")).toBeNull()
    expect(screen.getByTestId("unlock-result").props.caption).toBeUndefined()
  })

  // "Try again in the browser" asks for it, so Close leads there too.
  it("goes back to the browser on Close after a failure", async () => {
    const exitApp = jest.spyOn(BackHandler, "exitApp").mockImplementation(() => {})
    mockReadUnlockRequest.mockRejectedValue({ code: "E_REFUSED", message: "404" })
    const screen = renderScreen()
    await waitFor(() => screen.getByTestId("close-btn"))

    fireEvent.press(screen.getByTestId("close-btn"))

    expect(mockNavigation.popTo).toHaveBeenCalledWith("Dashboard")
    expect(exitApp).toHaveBeenCalledTimes(1)
  })

  it("offers to try again when the server didn't answer, and reads the code again", async () => {
    mockReadUnlockRequest.mockRejectedValueOnce({ code: "E_RETRY", message: "0" })
    const screen = renderScreen()
    await waitFor(() => expect(screen.getByText(en["colotaServer.err.offline"])).toBeTruthy())

    await act(async () => fireEvent.press(screen.getByTestId("retry-btn")))

    expect(mockReadUnlockRequest).toHaveBeenCalledTimes(2)
    expect(screen.getByTestId("unlock-btn")).toBeTruthy()
  })
})
