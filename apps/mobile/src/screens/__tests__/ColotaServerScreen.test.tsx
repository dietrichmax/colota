import React from "react"
import { act, fireEvent, render, waitFor } from "@testing-library/react-native"
import en from "../../i18n/locales/en.json"
import { ColotaServerScreen } from "../ColotaServerScreen"

jest.mock("../../hooks/useTheme", () => ({
  useTheme: () => ({ colors: require("@colota/shared").lightColors })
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

const mockGetServer = jest.fn()
const mockPair = jest.fn()
const mockHasAccount = jest.fn()
const mockAccountHasKeys = jest.fn()
const mockCreateAccount = jest.fn()
const mockShowWords = jest.fn()
jest.mock("../../services/ColotaServerService", () => ({
  __esModule: true,
  default: {
    getServer: () => mockGetServer(),
    pair: (server: string, code: string) => mockPair(server, code),
    hasAccount: () => mockHasAccount(),
    accountHasKeys: () => mockAccountHasKeys(),
    createAccount: (title: string) => mockCreateAccount(title),
    showWords: (title: string) => mockShowWords(title)
  }
}))

const mockIsValidEndpointProtocol = jest.fn()
const mockManualFlush = jest.fn()
jest.mock("../../services/NativeLocationService", () => ({
  __esModule: true,
  default: {
    isValidEndpointProtocol: (url: string) => mockIsValidEndpointProtocol(url),
    manualFlush: () => mockManualFlush()
  }
}))

const mockRestartTracking = jest.fn()
jest.mock("../../contexts/TrackingProvider", () => ({
  useTracking: () => ({ restartTracking: () => mockRestartTracking() })
}))

const mockShowAlert = jest.fn()
jest.mock("../../services/modalService", () => ({
  showAlert: (...args: unknown[]) => mockShowAlert(...args)
}))

jest.mock("../../components", () => {
  const R = require("react")
  const { View, Text, Pressable } = require("react-native")
  return {
    Container: ({ children }: any) => R.createElement(View, null, children),
    Card: ({ children }: any) => R.createElement(View, null, children),
    FieldMessage: ({ children }: any) => R.createElement(Text, null, children),
    TextField: require("../../testing/componentStubs").TextFieldStub,
    Button: (props: any) =>
      R.createElement(
        Pressable,
        { testID: props.testID, onPress: props.onPress, disabled: props.disabled },
        R.createElement(Text, null, props.title)
      )
  }
})

const server = "https://colota.example.org"
const words = Array.from({ length: 24 }, (_, i) => `word${i + 1}`)
const link = `colota://pair?server=${encodeURIComponent(server)}&code=token_123`

async function renderScreen(params?: object) {
  const screen = render(<ColotaServerScreen route={{ params } as any} navigation={{} as any} />)
  await waitFor(() => expect(mockGetServer).toHaveBeenCalled())
  return screen
}

beforeEach(() => {
  jest.clearAllMocks()
  mockGetServer.mockResolvedValue(null)
  mockPair.mockResolvedValue(undefined)
  mockIsValidEndpointProtocol.mockResolvedValue(true)
  mockHasAccount.mockResolvedValue(false)
  mockAccountHasKeys.mockResolvedValue(false)
  mockCreateAccount.mockResolvedValue(words)
  mockShowWords.mockResolvedValue(words)
  mockManualFlush.mockResolvedValue(true)
  mockRestartTracking.mockResolvedValue(false)
})

afterEach(() => jest.restoreAllMocks())

it("pairs with a pasted link only after the user saw the host and pressed Pair", async () => {
  const screen = await renderScreen()
  fireEvent.changeText(screen.getByTestId("link-input"), link)
  await act(async () => fireEvent.press(screen.getByTestId("continue-btn")))

  expect(screen.getByText(en["colotaServer.confirm"])).toBeTruthy()
  expect(screen.getByText("colota.example.org")).toBeTruthy()
  expect(mockPair).not.toHaveBeenCalled()

  mockGetServer.mockResolvedValue(server)
  await act(async () => fireEvent.press(screen.getByTestId("pair-btn")))

  expect(mockPair).toHaveBeenCalledWith(server, "token_123")
  expect(screen.getByText(en["colotaServer.paired"])).toBeTruthy()
  expect(screen.queryByTestId("pair-btn")).toBeNull()
})

it("asks for the same confirmation when a website or app opens the link", async () => {
  const screen = await renderScreen({ server: "http://192.168.1.10:8080", code: "token_123" })

  await waitFor(() => expect(screen.getByText("192.168.1.10:8080")).toBeTruthy())
  expect(screen.getByText(en["connection.endpoint.privateHttp"])).toBeTruthy()
  expect(mockPair).not.toHaveBeenCalled()

  fireEvent.press(screen.getByTestId("cancel-btn"))
  expect(screen.getByTestId("link-input")).toBeTruthy()
})

it("offers nothing to pair from a link whose host can't be trusted", async () => {
  const screen = await renderScreen({ server: "https://me@evil.example", code: "token_123" })

  expect(screen.queryByTestId("pair-btn")).toBeNull()
  await waitFor(() => expect(screen.getByText(en["colotaServer.link.invalid"])).toBeTruthy())

  fireEvent.changeText(screen.getByTestId("link-input"), "https://colota.example.org/pair")
  await act(async () => fireEvent.press(screen.getByTestId("continue-btn")))
  expect(screen.getByText(en["colotaServer.link.invalid"])).toBeTruthy()
  expect(mockPair).not.toHaveBeenCalled()
})

it("refuses an address the app will never send to before anyone confirms it", async () => {
  mockIsValidEndpointProtocol.mockResolvedValue(false)
  const screen = await renderScreen({ server: "http://colota.example.org", code: "token_123" })

  await waitFor(() => expect(screen.getByText(en["connection.endpoint.publicHttp"])).toBeTruthy())
  expect(mockIsValidEndpointProtocol).toHaveBeenCalledWith("http://colota.example.org")
  expect(screen.queryByTestId("pair-btn")).toBeNull()
})

// Android hands the same link to the app again when it comes back from recents.
it("keeps a paired phone paired when the link arrives again", async () => {
  mockGetServer.mockResolvedValue(server)
  const screen = await renderScreen({ server: "https://other.example", code: "token_123" })

  await waitFor(() => expect(screen.getByText(en["colotaServer.paired"])).toBeTruthy())
  expect(screen.getByText("colota.example.org")).toBeTruthy()
  expect(screen.queryByTestId("pair-btn")).toBeNull()
  expect(mockIsValidEndpointProtocol).not.toHaveBeenCalled()
})

it.each([
  ["E_REFUSED", "404", "colotaServer.err.used"],
  ["E_REFUSED", "400", "colotaServer.err.refused"],
  ["E_RATE_LIMITED", "Too many attempts", "colotaServer.err.rateLimited"],
  ["E_RETRY", "0", "colotaServer.err.noAnswer"],
  ["E_PAIR", "boom", "colotaServer.err.failed"]
] as const)("says what to do next when pairing ends in %s %s", async (code, message, key) => {
  mockPair.mockRejectedValue(Object.assign(new Error(message), { code }))
  const screen = await renderScreen({ server, code: "token_123" })
  await waitFor(() => expect(screen.getByTestId("pair-btn")).toBeTruthy())

  await act(async () => fireEvent.press(screen.getByTestId("pair-btn")))

  expect(mockShowAlert).toHaveBeenCalledWith(en["common.error"], en[key], "error")
  expect(screen.getByTestId("pair-btn")).toBeTruthy()
})

describe("on a paired phone", () => {
  beforeEach(() => mockGetServer.mockResolvedValue(server))

  async function createAccount() {
    const screen = await renderScreen()
    await waitFor(() => expect(screen.getByTestId("create-btn")).toBeTruthy())
    await act(async () => fireEvent.press(screen.getByTestId("create-btn")))
    return screen
  }

  it("creates the account behind the screen lock and starts the sync at once", async () => {
    await createAccount()

    expect(mockCreateAccount).toHaveBeenCalledWith(en["colotaServer.unlock"])
    expect(mockRestartTracking).toHaveBeenCalled()
    expect(mockManualFlush).toHaveBeenCalled()
  })

  it("keeps the words hidden until asked, so they don't show over someone's shoulder", async () => {
    const screen = await createAccount()

    expect(screen.queryByTestId("words")).toBeNull()
    expect(screen.getByTestId("written-btn").props.accessibilityState.disabled).toBe(true)

    fireEvent.press(screen.getByTestId("reveal-btn"))
    expect(screen.getByText("word24")).toBeTruthy()
  })

  // Positions 1, 6 and 24: the checks reach the first and the last word.
  it("lets the owner go on only with a copy that matches three of the words", async () => {
    jest
      .spyOn(Math, "random")
      .mockReturnValueOnce(0)
      .mockReturnValueOnce(5 / 24)
      .mockReturnValueOnce(23 / 24)
    const screen = await createAccount()
    fireEvent.press(screen.getByTestId("reveal-btn"))
    fireEvent.press(screen.getByTestId("written-btn"))

    expect(screen.getByText(en["colotaServer.check.word"].replace("{{n}}", "24"))).toBeTruthy()
    fireEvent.changeText(screen.getByTestId("check-input-0"), "word1")
    fireEvent.changeText(screen.getByTestId("check-input-1"), "word7")
    fireEvent.changeText(screen.getByTestId("check-input-2"), "word24")
    fireEvent.press(screen.getByTestId("check-btn"))
    expect(screen.getByText(en["colotaServer.check.mismatch"])).toBeTruthy()

    fireEvent.changeText(screen.getByTestId("check-input-1"), " Word6 ")
    fireEvent.press(screen.getByTestId("check-btn"))
    expect(screen.queryByTestId("check-btn")).toBeNull()
    expect(screen.getByTestId("show-words-btn")).toBeTruthy()
  })

  it("goes back from the check to the words, so the owner can read one they missed", async () => {
    const screen = await createAccount()
    fireEvent.press(screen.getByTestId("reveal-btn"))
    fireEvent.press(screen.getByTestId("written-btn"))

    fireEvent.press(screen.getByTestId("back-btn"))

    expect(screen.getByText("word24")).toBeTruthy()
    expect(screen.getByTestId("written-btn")).toBeTruthy()
  })

  it("makes no second set of words for an account another phone records to", async () => {
    mockAccountHasKeys.mockResolvedValue(true)
    const screen = await createAccount()

    expect(mockCreateAccount).not.toHaveBeenCalled()
    expect(mockShowAlert).toHaveBeenCalledWith(en["colotaServer.taken.title"], en["colotaServer.taken.message"])
    expect(screen.getByTestId("create-btn")).toBeTruthy()
  })

  it("stays quiet when the owner cancels the unlock but says why the phone can't go on otherwise", async () => {
    mockCreateAccount.mockRejectedValueOnce(Object.assign(new Error("Not confirmed"), { code: "E_CANCELLED" }))
    const screen = await createAccount()
    expect(mockShowAlert).not.toHaveBeenCalled()
    expect(mockManualFlush).not.toHaveBeenCalled()

    mockCreateAccount.mockRejectedValueOnce(Object.assign(new Error("No screen lock"), { code: "E_NO_LOCK" }))
    await act(async () => fireEvent.press(screen.getByTestId("create-btn")))
    expect(mockShowAlert).toHaveBeenCalledWith(en["common.error"], en["colotaServer.err.noLock"], "error")

    // A removed phone's token gets 401 for good, so "try again" would be wrong.
    mockAccountHasKeys.mockRejectedValueOnce(Object.assign(new Error("401"), { code: "E_REFUSED" }))
    await act(async () => fireEvent.press(screen.getByTestId("create-btn")))
    expect(mockShowAlert).toHaveBeenCalledWith(en["common.error"], en["colotaServer.err.removed"], "error")
  })

  it("shows the words again behind the screen lock without asking for them back", async () => {
    mockHasAccount.mockResolvedValue(true)
    const screen = await renderScreen()
    await waitFor(() => expect(screen.getByTestId("show-words-btn")).toBeTruthy())

    await act(async () => fireEvent.press(screen.getByTestId("show-words-btn")))
    expect(mockShowWords).toHaveBeenCalledWith(en["colotaServer.unlock"])
    fireEvent.press(screen.getByTestId("reveal-btn"))
    expect(screen.queryByTestId("written-btn")).toBeNull()

    fireEvent.press(screen.getByTestId("done-btn"))
    expect(screen.queryByTestId("words")).toBeNull()
  })

  it("sends what is waiting when the owner asks", async () => {
    mockHasAccount.mockResolvedValue(true)
    const screen = await renderScreen()
    await waitFor(() => expect(screen.getByTestId("sync-btn")).toBeTruthy())

    await act(async () => fireEvent.press(screen.getByTestId("sync-btn")))
    expect(mockManualFlush).toHaveBeenCalled()
    expect(screen.getByText(en["colotaServer.syncStarted"])).toBeTruthy()
  })
})
