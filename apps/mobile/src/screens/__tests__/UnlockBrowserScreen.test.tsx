import React from "react"
import { act, fireEvent, render, waitFor } from "@testing-library/react-native"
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
    readUnlockRequest: (id: string, key: string) => mockReadUnlockRequest(id, key),
    unlockBrowser: (id: string, key: string, title: string) => mockUnlockBrowser(id, key, title)
  }
}))

jest.mock("../../components", () => {
  const R = require("react")
  const { View, Text, Pressable } = require("react-native")
  return {
    Container: ({ children }: any) => R.createElement(View, null, children),
    Card: ({ children }: any) => R.createElement(View, null, children),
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

    await waitFor(() => expect(screen.getByText("Firefox on Linux asks to open your history.")).toBeTruthy())
    expect(screen.getByText(en["unlockBrowser.warning"])).toBeTruthy()
    expect(mockReadUnlockRequest).toHaveBeenCalledWith(ID, KEY)
    expect(mockUnlockBrowser).not.toHaveBeenCalled()
  })

  it("unlocks behind the screen lock and says it's done", async () => {
    const screen = renderScreen()
    await waitFor(() => screen.getByTestId("unlock-btn"))

    await act(async () => fireEvent.press(screen.getByTestId("unlock-btn")))

    expect(mockUnlockBrowser).toHaveBeenCalledWith(ID, KEY, en["colotaServer.unlock"])
    expect(screen.getByText(en["unlockBrowser.done"])).toBeTruthy()
    fireEvent.press(screen.getByTestId("close-btn"))
    expect(mockNavigation.popTo).toHaveBeenCalledWith("Dashboard")
  })

  it("stays ready when the owner cancels the screen lock", async () => {
    mockUnlockBrowser.mockRejectedValue({ code: "E_CANCELLED" })
    const screen = renderScreen()
    await waitFor(() => screen.getByTestId("unlock-btn"))

    await act(async () => fireEvent.press(screen.getByTestId("unlock-btn")))

    expect(screen.getByTestId("unlock-btn")).toBeTruthy()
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

  it("asks for a new code once this one is gone, since trying it again can't help", async () => {
    mockReadUnlockRequest.mockRejectedValue({ code: "E_REFUSED", message: "404" })
    const screen = renderScreen()

    await waitFor(() => expect(screen.getByText(en["unlockBrowser.err.gone"])).toBeTruthy())
    expect(screen.queryByTestId("retry-btn")).toBeNull()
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
