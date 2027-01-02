import React from "react"
import { act, fireEvent, render, waitFor, within } from "@testing-library/react-native"
import { DeviceEventEmitter, ScrollView, Share } from "react-native"
import { lightColors } from "@colota/shared"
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
const mockAccountKeys = jest.fn()
const mockCreateAccount = jest.fn()
const mockShowWords = jest.fn()
const mockCheckWords = jest.fn()
const mockRestore = jest.fn()
const mockPairingState = jest.fn()
const mockHideFromRecents = jest.fn()
const mockUnpair = jest.fn()
const mockGetStatus = jest.fn()
const mockSyncNow = jest.fn()
const mockTurnOnBrowserReading = jest.fn()
const mockHasWrappedKey = jest.fn()
const mockCreateLiveLink = jest.fn()
const mockGetLiveLinks = jest.fn()
const mockEndLiveLink = jest.fn()
jest.mock("../../services/ColotaServerService", () => ({
  __esModule: true,
  default: {
    getServer: () => mockGetServer(),
    pair: (server: string, code: string) => mockPair(server, code),
    hasAccount: () => mockHasAccount(),
    accountKeys: () => mockAccountKeys(),
    createAccount: (title: string) => mockCreateAccount(title),
    showWords: (title: string) => mockShowWords(title),
    checkWords: (text: string) => mockCheckWords(text),
    restore: (text: string, password: string, title: string) => mockRestore(text, password, title),
    pairingState: () => mockPairingState(),
    hideFromRecents: (hide: boolean) => mockHideFromRecents(hide),
    unpair: () => mockUnpair(),
    getStatus: () => mockGetStatus(),
    syncNow: () => mockSyncNow(),
    turnOnBrowserReading: (password: string, title: string) => mockTurnOnBrowserReading(password, title),
    hasWrappedKey: () => mockHasWrappedKey(),
    createLiveLink: (hours: number) => mockCreateLiveLink(hours),
    getLiveLinks: () => mockGetLiveLinks(),
    endLiveLink: (id: string) => mockEndLiveLink(id)
  }
}))

const mockRestartTracking = jest.fn()
const mockStartTracking = jest.fn()
let mockTracking = false
let mockOffline = false
jest.mock("../../contexts/TrackingProvider", () => ({
  useTracking: () => ({
    restartTracking: () => mockRestartTracking(),
    startTracking: () => mockStartTracking(),
    tracking: mockTracking,
    settings: { isOfflineMode: mockOffline }
  })
}))

const mockShowAlert = jest.fn()
const mockShowChoice = jest.fn()
const mockShowConfirm = jest.fn()
jest.mock("../../services/modalService", () => ({
  showAlert: (...args: unknown[]) => mockShowAlert(...args),
  showChoice: (options: unknown) => mockShowChoice(options),
  showConfirm: (options: unknown) => mockShowConfirm(options)
}))

let mockFontScale = 1
jest.mock("react-native/Libraries/Utilities/useWindowDimensions", () => ({
  __esModule: true,
  default: () => ({ width: 400, height: 800, scale: 2, fontScale: mockFontScale })
}))

// The real ChoiceDialog renders inside it, so the footer it is handed can be told from the rows.
jest.mock("../../components/ui/DialogShell", () => {
  const R = require("react")
  const { View, Text } = require("react-native")
  return {
    DialogShell: ({ visible, title, children, footer }: any) =>
      visible
        ? R.createElement(
            View,
            null,
            R.createElement(Text, null, title),
            children,
            R.createElement(View, { testID: "dialog-footer" }, footer)
          )
        : null
  }
})

jest.mock("../../components", () => {
  const R = require("react")
  const { View, Text, Pressable } = require("react-native")
  return {
    ScreenLoading: () => null,
    Container: ({ children }: any) => R.createElement(View, null, children),
    Card: ({ children }: any) => R.createElement(View, null, children),
    Divider: () => R.createElement(View, null),
    FieldMessage: ({ children }: any) => R.createElement(Text, null, children),
    SectionTitle: ({ children }: any) => R.createElement(Text, null, children),
    Intro: ({ children }: any) => R.createElement(Text, null, children),
    Description: ({ children }: any) => R.createElement(Text, null, children),
    StateLine: ({ label, caption, iconColor, testID }: any) =>
      R.createElement(
        View,
        { testID, iconColor },
        R.createElement(Text, null, label),
        R.createElement(Text, null, caption)
      ),
    EmptyState: ({ title, hint }: any) =>
      R.createElement(View, null, R.createElement(Text, null, title), R.createElement(Text, null, hint)),
    SpinningLoader: Object.assign(() => null, { displayName: "SpinningLoader" }),
    ChoiceDialog: (props: any) =>
      R.createElement(jest.requireActual("../../components/ui/ChoiceDialog").ChoiceDialog, props),
    ListItem: (props: any) =>
      R.createElement(
        View,
        null,
        R.createElement(
          Pressable,
          {
            testID: props.testID,
            onPress: props.onPress,
            iconColor: props.iconColor,
            accessibilityHint: props.accessibilityHint,
            accessibilityValue: { text: props.trailingIcon?.displayName ?? "chevron" }
          },
          R.createElement(Text, null, props.label),
          props.sub ? R.createElement(Text, null, props.sub) : null
        ),
        props.trailing
      ),
    IconButton: (props: any) =>
      R.createElement(Pressable, {
        testID: props.testID,
        onPress: props.onPress,
        accessibilityLabel: props.accessibilityLabel
      }),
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
  mockFontScale = 1
  mockGetServer.mockResolvedValue(null)
  mockPair.mockResolvedValue(undefined)
  mockHasAccount.mockResolvedValue(false)
  mockAccountKeys.mockResolvedValue(null)
  mockCreateAccount.mockResolvedValue(words)
  mockShowWords.mockResolvedValue(words)
  mockCheckWords.mockImplementation(async (text: string) => {
    const typed = text.split(/[\s,]+/).filter(Boolean)
    const unknown = typed.filter((word) => !/^word\d+$/.test(word))
    return { count: typed.length, unknown, valid: typed.length === 24 && unknown.length === 0 }
  })
  mockRestore.mockResolvedValue(undefined)
  mockPairingState.mockResolvedValue({ state: "paired", email: "anna@example.com" })
  mockUnpair.mockResolvedValue(true)
  mockGetStatus.mockResolvedValue(null)
  mockHasWrappedKey.mockResolvedValue(true)
  mockSyncNow.mockResolvedValue(null)
  mockRestartTracking.mockResolvedValue(false)
  mockStartTracking.mockResolvedValue(undefined)
  mockTracking = false
  mockOffline = false
  mockGetLiveLinks.mockResolvedValue([])
  mockEndLiveLink.mockResolvedValue(undefined)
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
  expect(within(screen.getByTestId("server-line")).getByText("colota.example.org")).toBeTruthy()
  expect(screen.queryByTestId("pair-btn")).toBeNull()
})

it("names the account a new pairing belongs to, since a link can pair the phone with someone else's", async () => {
  const screen = await renderScreen()
  fireEvent.changeText(screen.getByTestId("link-input"), link)
  await act(async () => fireEvent.press(screen.getByTestId("continue-btn")))
  mockGetServer.mockResolvedValue(server)
  await act(async () => fireEvent.press(screen.getByTestId("pair-btn")))

  await waitFor(() => expect(within(screen.getByTestId("server-line")).getByText("anna@example.com")).toBeTruthy())
})

describe("the account's email after the pairing changed", () => {
  const other = "https://other.example.net"
  const noAnswer = () => Object.assign(new Error("0"), { code: "E_RETRY" })

  async function unpair(screen: Awaited<ReturnType<typeof renderScreen>>) {
    mockGetServer.mockResolvedValue(null)
    mockShowConfirm.mockResolvedValueOnce(true)
    await act(async () => fireEvent.press(screen.getByTestId("unpair-btn")))
    await waitFor(() => expect(screen.getByTestId("link-input")).toBeTruthy())
  }

  async function pairWithOther(screen: Awaited<ReturnType<typeof renderScreen>>) {
    fireEvent.changeText(
      screen.getByTestId("link-input"),
      `colota://pair?server=${encodeURIComponent(other)}&code=token_456`
    )
    await act(async () => fireEvent.press(screen.getByTestId("continue-btn")))
    mockGetServer.mockResolvedValue(other)
    await act(async () => fireEvent.press(screen.getByTestId("pair-btn")))
    return within(screen.getByTestId("server-line"))
  }

  it("shows the new server's address while it gives no answer, never the account of the pairing before", async () => {
    mockGetServer.mockResolvedValue(server)
    const screen = await renderScreen()
    await waitFor(() => expect(within(screen.getByTestId("server-line")).getByText("anna@example.com")).toBeTruthy())

    await unpair(screen)
    mockPairingState.mockRejectedValue(noAnswer())
    const line = await pairWithOther(screen)

    expect(line.getByText(other)).toBeTruthy()
    expect(line.queryByText("anna@example.com")).toBeNull()
  })

  it("drops a device's answer that lands after unpairing, so it can't name the old account under the next pairing", async () => {
    mockGetServer.mockResolvedValue(server)
    let answer: (value: unknown) => void = () => {}
    mockPairingState.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)))
    const screen = await renderScreen()
    await waitFor(() => expect(screen.getByTestId("unpair-btn")).toBeTruthy())

    await unpair(screen)
    await act(async () => answer({ state: "removed", email: "anna@example.com" }))
    mockPairingState.mockRejectedValue(noAnswer())
    const line = await pairWithOther(screen)

    expect(line.getByText(other)).toBeTruthy()
    expect(line.queryByText("anna@example.com")).toBeNull()
    expect(screen.getByTestId("create-btn")).toBeTruthy()
  })

  it("keeps the email when a later read of the device fails, so the line doesn't change while the phone is offline", async () => {
    mockGetServer.mockResolvedValue(server)
    const screen = await renderScreen()
    await waitFor(() => expect(within(screen.getByTestId("server-line")).getByText("anna@example.com")).toBeTruthy())

    // Unpair reads the server again. Here the phone is still paired, as on a second focus.
    mockPairingState.mockRejectedValue(noAnswer())
    mockShowConfirm.mockResolvedValueOnce(true)
    await act(async () => fireEvent.press(screen.getByTestId("unpair-btn")))

    await waitFor(() => expect(mockPairingState).toHaveBeenCalledTimes(2))
    expect(within(screen.getByTestId("server-line")).getByText("anna@example.com")).toBeTruthy()
  })
})

it("pairs once on two presses inside one render, since the code works only once", async () => {
  const screen = await renderScreen({ server, code: "token_123" })
  const pair = await screen.findByTestId("pair-btn")

  await act(async () => {
    fireEvent.press(pair)
    fireEvent.press(pair)
  })

  expect(mockPair).toHaveBeenCalledTimes(1)
})

it("asks for the same confirmation when a website or app opens the link", async () => {
  const screen = await renderScreen({ server, code: "token_123" })

  await waitFor(() => expect(screen.getByText("colota.example.org")).toBeTruthy())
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

it.each(["http://colota.example.org", "http://192.168.1.10:8080", "http://localhost.example.org"])(
  "refuses plain http to %s before anyone confirms it, since the app would never send there",
  async (address) => {
    const screen = await renderScreen({ server: address, code: "token_123" })

    await waitFor(() => expect(screen.getByText(en["colotaServer.link.https"])).toBeTruthy())
    expect(screen.queryByTestId("pair-btn")).toBeNull()
  }
)

it("offers a server on this device over plain http, as adb reverse gives a development server", async () => {
  const screen = await renderScreen({ server: "http://localhost:3300", code: "token_123" })

  await waitFor(() => expect(screen.getByTestId("pair-btn")).toBeTruthy())
})

// Android hands the same link to the app again when it comes back from recents.
it("keeps a paired phone paired when the link arrives again", async () => {
  mockGetServer.mockResolvedValue(server)
  const screen = await renderScreen({ server: "https://other.example", code: "token_123" })

  await waitFor(() => expect(screen.getByTestId("server-line")).toBeTruthy())
  expect(screen.getByText("colota.example.org")).toBeTruthy()
  expect(screen.queryByTestId("pair-btn")).toBeNull()
})

it.each([
  ["E_REFUSED", "404", "colotaServer.err.used"],
  ["E_REFUSED", "400", "colotaServer.err.refused"],
  ["E_RATE_LIMITED", "Too many attempts", "colotaServer.err.rateLimited"],
  ["E_RETRY", "0", "colotaServer.err.noAnswer"],
  ["E_UNTRUSTED", "0", "colotaServer.err.untrusted"],
  ["E_PAIR", "boom", "colotaServer.err.failed"]
] as const)("says what to do next when pairing ends in %s %s", async (code, message, key) => {
  mockPair.mockRejectedValue(Object.assign(new Error(message), { code }))
  const screen = await renderScreen({ server, code: "token_123" })
  await waitFor(() => expect(screen.getByTestId("pair-btn")).toBeTruthy())

  await act(async () => fireEvent.press(screen.getByTestId("pair-btn")))

  expect(mockShowAlert).toHaveBeenCalledWith(en["common.error"], en[key], "error")
  expect(screen.getByTestId("pair-btn")).toBeTruthy()
})

// Connection names its server card the same way, so the two screens read as one app.
it.each([
  ["confirming a link", () => {}, { server, code: "token_123" }, "pair-btn"],
  ["without an account", () => mockGetServer.mockResolvedValue(server), undefined, "create-btn"],
  [
    "taking over an account",
    () => {
      mockGetServer.mockResolvedValue(server)
      mockAccountKeys.mockResolvedValue({ wrappedKey: true })
    },
    undefined,
    "restore-btn"
  ],
  [
    "recording to its own account",
    () => {
      mockGetServer.mockResolvedValue(server)
      mockHasAccount.mockResolvedValue(true)
    },
    undefined,
    "sync-now-row"
  ],
  [
    "removed from the server",
    () => {
      mockGetServer.mockResolvedValue(server)
      mockHasAccount.mockResolvedValue(true)
      mockPairingState.mockResolvedValue({ state: "removed", email: null })
    },
    undefined,
    "removed-line"
  ]
])("titles the server card Server when %s", async (_state, setUp, params, shown) => {
  setUp()
  const screen = await renderScreen(params)
  await waitFor(() => expect(screen.getByTestId(shown)).toBeTruthy())

  expect(screen.getAllByText(en["common.server"])).toHaveLength(1)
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
    expect(mockSyncNow).toHaveBeenCalled()
  })

  it("keeps the words hidden until asked, so they don't show over someone's shoulder", async () => {
    const screen = await createAccount()

    expect(screen.queryByTestId("words")).toBeNull()
    expect(screen.getByText(en["colotaServer.words.warning"])).toBeTruthy()
    expect(screen.getByTestId("written-btn").props.accessibilityState.disabled).toBe(true)

    fireEvent.press(screen.getByTestId("reveal-btn"))
    expect(screen.getByText("word24")).toBeTruthy()
  })

  const leaveForeground = () =>
    act(async () => {
      const { AppState } = require("react-native")
      const listeners = (AppState.addEventListener as jest.Mock).mock.calls
      listeners
        .filter((call: unknown[]) => call[0] === "change")
        .at(-1)[1]("background")
    })

  it("hides the words again when the app leaves the foreground, so they aren't open when it comes back", async () => {
    const screen = await createAccount()
    fireEvent.press(screen.getByTestId("reveal-btn"))
    expect(screen.getByText("word24")).toBeTruthy()

    await leaveForeground()

    expect(screen.queryByTestId("words")).toBeNull()
    expect(screen.getByTestId("reveal-btn")).toBeTruthy()
  })

  it("keeps the check and its answers when the app leaves the foreground, and Recents still gets no picture", async () => {
    const screen = await createAccount()
    fireEvent.press(screen.getByTestId("reveal-btn"))
    fireEvent.press(screen.getByTestId("written-btn"))
    fireEvent.changeText(screen.getByTestId("check-input-0"), "word1")

    await leaveForeground()

    expect(screen.getByTestId("check-input-0").props.value).toBe("word1")
    expect(mockHideFromRecents.mock.calls).toEqual([[true]])
  })

  it("keeps a picture of the words page out of Recents until it closes, since Recents would show the words", async () => {
    mockHasAccount.mockResolvedValue(true)
    const screen = await renderScreen()
    await waitFor(() => expect(screen.getByTestId("show-words-row")).toBeTruthy())
    expect(mockHideFromRecents).not.toHaveBeenCalled()

    await act(async () => fireEvent.press(screen.getByTestId("show-words-row")))
    expect(mockHideFromRecents).toHaveBeenLastCalledWith(true)

    fireEvent.press(screen.getByTestId("done-btn"))
    expect(mockHideFromRecents).toHaveBeenLastCalledWith(false)
  })

  // People copy two columns top to bottom, so 1 and 2 side by side would put 1, 3, 5 down the left.
  it("reads the words down the columns, 1 to 12 on the left and 13 to 24 on the right", async () => {
    const screen = await createAccount()
    fireEvent.press(screen.getByTestId("reveal-btn"))

    const column = (c: number) => {
      const texts = within(screen.getByTestId(`words-column-${c}`))
        .getAllByText(/./)
        .map((node) => String(node.props.children))
      return { numbers: texts.filter((_, i) => i % 2 === 0).map(Number), words: texts.filter((_, i) => i % 2 === 1) }
    }
    const numbers = (from: number) => Array.from({ length: 12 }, (_, i) => from + i)

    expect(column(0)).toEqual({ numbers: numbers(1), words: words.slice(0, 12) })
    expect(column(1)).toEqual({ numbers: numbers(13), words: words.slice(12) })
  })

  // At large text a word breaks inside half the card and the two columns drift apart.
  it("lists the words in one column, 1 to 24, once the text is set larger than 130 %", async () => {
    const numbersIn = async (fontScale: number) => {
      mockFontScale = fontScale
      const screen = await createAccount()
      fireEvent.press(screen.getByTestId("reveal-btn"))
      const columns = [0, 1].map((c) =>
        screen.queryByTestId(`words-column-${c}`)
          ? within(screen.getByTestId(`words-column-${c}`))
              .getAllByText(/./)
              .map((node) => String(node.props.children))
          : null
      )
      screen.unmount()
      return columns
    }

    expect((await numbersIn(1.3))[1]).not.toBeNull()
    const [only, second] = await numbersIn(1.5)
    expect(second).toBeNull()
    expect(only!.filter((_, i) => i % 2 === 0).map(Number)).toEqual(Array.from({ length: 24 }, (_, i) => i + 1))
    expect(only!.filter((_, i) => i % 2 === 1)).toEqual(words)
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
    expect(screen.getByTestId("browser-skip-btn")).toBeTruthy()
  })

  it("goes back from the check to the words, so the owner can read one they missed", async () => {
    const screen = await createAccount()
    fireEvent.press(screen.getByTestId("reveal-btn"))
    fireEvent.press(screen.getByTestId("written-btn"))

    fireEvent.press(screen.getByTestId("back-btn"))

    expect(screen.getByText("word24")).toBeTruthy()
    expect(screen.getByTestId("written-btn")).toBeTruthy()
  })

  it("makes no second set of words for an account another phone records to, and offers the takeover", async () => {
    const screen = await renderScreen()
    await waitFor(() => expect(screen.getByTestId("create-btn")).toBeTruthy())
    mockAccountKeys.mockResolvedValue({ wrappedKey: false })
    await act(async () => fireEvent.press(screen.getByTestId("create-btn")))

    expect(mockCreateAccount).not.toHaveBeenCalled()
    expect(screen.getByTestId("restore-input")).toBeTruthy()
    expect(screen.queryByTestId("create-btn")).toBeNull()
  })

  async function typePassword(screen: Awaited<ReturnType<typeof renderScreen>>, password = "sign-in password") {
    await act(async () => {
      fireEvent.changeText(screen.getByTestId("restore-password"), password)
    })
  }

  describe("when the account records on another phone and the server holds no password copy", () => {
    beforeEach(() => mockAccountKeys.mockResolvedValue({ wrappedKey: false }))

    async function renderTakeover() {
      const screen = await renderScreen()
      await waitFor(() => expect(screen.getByTestId("restore-input")).toBeTruthy())
      return screen
    }

    async function type(screen: Awaited<ReturnType<typeof renderScreen>>, text: string) {
      await act(async () => {
        fireEvent.changeText(screen.getByTestId("restore-input"), text)
      })
    }

    it("keeps a picture of the typed words out of Recents while the words field shows", async () => {
      const screen = await renderTakeover()
      expect(mockHideFromRecents.mock.calls).toEqual([[true]])

      screen.unmount()
      expect(mockHideFromRecents).toHaveBeenLastCalledWith(false)
    })

    it("asks for the words with the password on opening, so the owner never makes words for an account in use", async () => {
      const screen = await renderTakeover()

      expect(screen.getByText(en["colotaServer.restore.wordsHint"])).toBeTruthy()
      expect(screen.getByTestId("restore-password")).toBeTruthy()
      expect(screen.queryByTestId("restore-mode-btn")).toBeNull()
      expect(screen.queryByTestId("create-btn")).toBeNull()
    })

    it("counts the words and names the ones not on the list, so a typo shows before anything is sent", async () => {
      const screen = await renderTakeover()
      await typePassword(screen)

      await type(screen, "word1, word2")
      expect(screen.getByText("2 of 24 words")).toBeTruthy()
      expect(screen.getByTestId("restore-btn").props.accessibilityState.disabled).toBe(true)

      await type(screen, [...words.slice(0, 23), "wrod24"].join(" "))
      expect(screen.getByText(en["colotaServer.restore.unknown"].replace("{{words}}", "wrod24"))).toBeTruthy()
      expect(screen.getByTestId("restore-btn").props.accessibilityState.disabled).toBe(true)

      mockCheckWords.mockResolvedValueOnce({ count: 24, unknown: [], valid: false })
      await type(screen, [...words.slice(1), words[0]].join(" "))
      expect(screen.getByText(en["colotaServer.restore.mismatch"])).toBeTruthy()
      expect(mockRestore).not.toHaveBeenCalled()
    })

    it("waits for the password too, since the switch needs it", async () => {
      const screen = await renderTakeover()
      await type(screen, words.join(" "))

      expect(screen.getByTestId("restore-btn").props.accessibilityState.disabled).toBe(true)
      await typePassword(screen)
      expect(screen.getByTestId("restore-btn").props.accessibilityState.disabled).toBe(false)
    })

    it("ignores a check that comes back after a newer keystroke, so the count never goes back", async () => {
      let late: (value: object) => void = () => {}
      mockCheckWords.mockImplementationOnce(() => new Promise((resolve) => (late = resolve)))
      const screen = await renderTakeover()
      await typePassword(screen)

      await type(screen, "word1")
      await type(screen, words.join(" "))
      await act(async () => late({ count: 1, unknown: [], valid: false }))

      expect(screen.getByText("24 of 24 words")).toBeTruthy()
      expect(screen.getByTestId("restore-btn").props.accessibilityState.disabled).toBe(false)
    })

    it("moves the account behind the screen lock and starts the sync at once", async () => {
      const screen = await renderTakeover()
      await type(screen, words.join(" "))
      await typePassword(screen)

      await act(async () => fireEvent.press(screen.getByTestId("restore-btn")))

      expect(mockRestore).toHaveBeenCalledWith(words.join(" "), "sign-in password", en["colotaServer.unlock"])
      expect(mockRestartTracking).toHaveBeenCalled()
      expect(mockSyncNow).toHaveBeenCalled()
      expect(screen.getByTestId("show-words-row")).toBeTruthy()
    })

    it("asks for the password after a takeover only as a card, when the server holds no wrapped key", async () => {
      const screen = await renderTakeover()
      await type(screen, words.join(" "))
      await typePassword(screen)
      mockHasWrappedKey.mockResolvedValue(false)

      await act(async () => fireEvent.press(screen.getByTestId("restore-btn")))

      expect(screen.getByTestId("browser-set-up-btn")).toBeTruthy()
      expect(screen.getByTestId("show-words-row")).toBeTruthy()
      expect(screen.queryByTestId("browser-skip-btn")).toBeNull()
    })

    it("takes a second tap during the unlock as the same takeover, so no second switch starts", async () => {
      let finish: () => void = () => {}
      mockRestore.mockImplementationOnce(() => new Promise<void>((resolve) => (finish = resolve)))
      const screen = await renderTakeover()
      await type(screen, words.join(" "))
      await typePassword(screen)

      await act(async () => {
        fireEvent.press(screen.getByTestId("restore-btn"))
        fireEvent.press(screen.getByTestId("restore-btn"))
      })
      await act(async () => finish())

      expect(mockRestore).toHaveBeenCalledTimes(1)
    })

    it.each([
      ["E_WRONG_SEED", "The seed is not the account's", "colotaServer.restore.err.otherWords"],
      ["E_RETRY", "503", "colotaServer.err.offline"],
      ["E_UNTRUSTED", "0", "colotaServer.err.untrusted"],
      ["E_ACCOUNT", "This phone has an account", "colotaServer.err.account"]
    ] as const)("says what to do next when the takeover ends in %s %s", async (code, message, key) => {
      mockRestore.mockRejectedValue(Object.assign(new Error(message), { code }))
      const screen = await renderTakeover()
      await type(screen, words.join(" "))
      await typePassword(screen)

      await act(async () => fireEvent.press(screen.getByTestId("restore-btn")))

      expect(mockShowAlert).toHaveBeenCalledWith(en["common.error"], en[key], "error")
      expect(mockRestartTracking).not.toHaveBeenCalled()
      expect(screen.getByTestId("restore-btn")).toBeTruthy()
    })

    it("says on the field when the password is wrong, was just changed or tried too often", async () => {
      const screen = await renderTakeover()
      await type(screen, words.join(" "))
      await typePassword(screen)

      for (const [code, message, text] of [
        ["E_REFUSED", "403", en["colotaServer.browser.err.wrong"]],
        ["E_REFUSED", "409", en["colotaServer.browser.err.changed"]],
        ["E_RATE_LIMITED", "0", en["colotaServer.browser.err.limitedLater"]]
      ]) {
        mockRestore.mockRejectedValueOnce(Object.assign(new Error(message), { code }))
        await act(async () => fireEvent.press(screen.getByTestId("restore-btn")))
        expect(screen.getByText(text)).toBeTruthy()
      }
      expect(mockShowAlert).not.toHaveBeenCalled()
    })

    it("stays quiet when the owner cancels the unlock", async () => {
      mockRestore.mockRejectedValue(Object.assign(new Error("Not confirmed"), { code: "E_CANCELLED" }))
      const screen = await renderTakeover()
      await type(screen, words.join(" "))
      await typePassword(screen)

      await act(async () => fireEvent.press(screen.getByTestId("restore-btn")))

      expect(mockShowAlert).not.toHaveBeenCalled()
    })

    it("drops an account answer that lands after unpairing, so an unpaired phone shows no takeover", async () => {
      mockRestore.mockRejectedValue(Object.assign(new Error("404"), { code: "E_REFUSED" }))
      const screen = await renderTakeover()
      await type(screen, words.join(" "))
      await typePassword(screen)
      let answer: (value: unknown) => void = () => {}
      mockAccountKeys.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)))
      await act(async () => fireEvent.press(screen.getByTestId("restore-btn")))

      mockGetServer.mockResolvedValue(null)
      mockShowConfirm.mockResolvedValueOnce(true)
      await act(async () => fireEvent.press(screen.getByTestId("unpair-btn")))
      await waitFor(() => expect(screen.getByTestId("link-input")).toBeTruthy())
      await act(async () => answer({ wrappedKey: false }))

      expect(screen.getByTestId("link-input")).toBeTruthy()
      expect(screen.queryByTestId("restore-input")).toBeNull()
    })

    it("offers to create the account when it turns out to have no phone after all", async () => {
      mockRestore.mockRejectedValue(Object.assign(new Error("404"), { code: "E_REFUSED" }))
      const screen = await renderTakeover()
      await type(screen, words.join(" "))
      await typePassword(screen)
      mockAccountKeys.mockResolvedValue(null)

      await act(async () => fireEvent.press(screen.getByTestId("restore-btn")))

      expect(mockShowAlert).not.toHaveBeenCalled()
      await waitFor(() => expect(screen.getByTestId("create-btn")).toBeTruthy())
    })
  })

  describe("when the account records on another phone and the server holds a password copy", () => {
    beforeEach(() => mockAccountKeys.mockResolvedValue({ wrappedKey: true }))

    async function renderTakeover() {
      const screen = await renderScreen()
      await waitFor(() => expect(screen.getByTestId("restore-password")).toBeTruthy())
      return screen
    }

    it("asks for the password alone and moves the account with it", async () => {
      const screen = await renderTakeover()
      expect(screen.getByText(en["colotaServer.restore.hint"])).toBeTruthy()
      expect(screen.queryByTestId("restore-input")).toBeNull()
      expect(mockHideFromRecents).not.toHaveBeenCalled()
      expect(screen.getByTestId("restore-btn").props.accessibilityState.disabled).toBe(true)

      await typePassword(screen)
      await act(async () => fireEvent.press(screen.getByTestId("restore-btn")))

      expect(mockRestore).toHaveBeenCalledWith("", "sign-in password", en["colotaServer.unlock"])
      expect(mockRestartTracking).toHaveBeenCalled()
    })

    it("lets the owner use the words instead and sends them only while they are shown", async () => {
      const screen = await renderTakeover()
      await typePassword(screen)

      fireEvent.press(screen.getByTestId("restore-mode-btn"))
      expect(screen.getByText(en["colotaServer.restore.wordsHint"])).toBeTruthy()
      await act(async () => {
        fireEvent.changeText(screen.getByTestId("restore-input"), words.join(" "))
      })
      fireEvent.press(screen.getByTestId("restore-mode-btn"))
      expect(screen.queryByTestId("restore-input")).toBeNull()

      await act(async () => fireEvent.press(screen.getByTestId("restore-btn")))
      expect(mockRestore).toHaveBeenCalledWith("", "sign-in password", en["colotaServer.unlock"])
    })

    it("turns to the words when the server's copy doesn't open the account", async () => {
      mockRestore.mockRejectedValueOnce(
        Object.assign(new Error("The seed is not the account's"), { code: "E_WRONG_SEED" })
      )
      const screen = await renderTakeover()
      await typePassword(screen)

      await act(async () => fireEvent.press(screen.getByTestId("restore-btn")))

      expect(mockShowAlert).toHaveBeenCalledWith(en["common.error"], en["colotaServer.restore.err.copy"], "error")
      expect(screen.getByTestId("restore-input")).toBeTruthy()
    })

    // A password reset in the browser drops the copy between the screen's read and the press.
    it("reads the account again when the copy is gone, and asks for the words", async () => {
      mockRestore.mockRejectedValueOnce(Object.assign(new Error("404"), { code: "E_REFUSED" }))
      const screen = await renderTakeover()
      await typePassword(screen)
      mockAccountKeys.mockResolvedValue({ wrappedKey: false })

      await act(async () => fireEvent.press(screen.getByTestId("restore-btn")))

      expect(mockShowAlert).not.toHaveBeenCalled()
      await waitFor(() => expect(screen.getByTestId("restore-input")).toBeTruthy())
      expect(screen.queryByTestId("restore-mode-btn")).toBeNull()
    })
  })

  it("stays quiet when the owner cancels the unlock but says why the phone can't go on otherwise", async () => {
    mockCreateAccount.mockRejectedValueOnce(Object.assign(new Error("Not confirmed"), { code: "E_CANCELLED" }))
    const screen = await createAccount()
    expect(mockShowAlert).not.toHaveBeenCalled()
    expect(mockSyncNow).not.toHaveBeenCalled()

    mockCreateAccount.mockRejectedValueOnce(Object.assign(new Error("No screen lock"), { code: "E_NO_LOCK" }))
    await act(async () => fireEvent.press(screen.getByTestId("create-btn")))
    expect(mockShowAlert).toHaveBeenCalledWith(en["common.error"], en["colotaServer.err.noLock"], "error")

    // A removed phone's token gets 401 for good, so "try again" would be wrong.
    mockAccountKeys.mockRejectedValueOnce(Object.assign(new Error("401"), { code: "E_REFUSED" }))
    await act(async () => fireEvent.press(screen.getByTestId("create-btn")))
    expect(mockShowAlert).toHaveBeenCalledWith(en["common.error"], en["colotaServer.err.removed"], "error")
  })

  it("shows the words again behind the screen lock without asking for them back", async () => {
    mockHasAccount.mockResolvedValue(true)
    const screen = await renderScreen()
    await waitFor(() => expect(screen.getByTestId("show-words-row")).toBeTruthy())

    await act(async () => fireEvent.press(screen.getByTestId("show-words-row")))
    expect(mockShowWords).toHaveBeenCalledWith(en["colotaServer.unlock"])
    fireEvent.press(screen.getByTestId("reveal-btn"))
    expect(screen.queryByTestId("written-btn")).toBeNull()

    fireEvent.press(screen.getByTestId("done-btn"))
    expect(screen.queryByTestId("words")).toBeNull()
    expect(screen.queryByTestId("browser-skip-btn")).toBeNull()
  })

  // A result outside its block reads as a note on the section after it.
  it("sends what is waiting when the owner asks, and says so in the server's own block", async () => {
    mockHasAccount.mockResolvedValue(true)
    const screen = await renderScreen()
    await waitFor(() => expect(screen.getByTestId("sync-now-row")).toBeTruthy())

    await act(async () => fireEvent.press(screen.getByTestId("sync-now-row")))
    expect(mockSyncNow).toHaveBeenCalled()
    expect(within(screen.getByTestId("server-section")).getByText(en["colotaServer.syncStarted"])).toBeTruthy()
    expect(within(screen.getByTestId("live-section")).queryByText(en["colotaServer.syncStarted"])).toBeNull()
  })

  // Data management's hint speaks of the queue, which Colota Server doesn't upload from.
  it("tells TalkBack what Sync now does here", async () => {
    mockHasAccount.mockResolvedValue(true)
    const screen = await renderScreen()
    await waitFor(() => expect(screen.getByTestId("sync-now-row")).toBeTruthy())

    expect(screen.getByTestId("sync-now-row").props.accessibilityHint).toBe(en["colotaServer.syncNow.hint"])
  })

  // Left standing, "Sync started." would still claim a sync hours later.
  it("drops Sync started once a sync pass ends", async () => {
    mockHasAccount.mockResolvedValue(true)
    const screen = await renderScreen()
    await waitFor(() => expect(screen.getByTestId("sync-now-row")).toBeTruthy())
    await act(async () => {
      fireEvent.press(screen.getByTestId("sync-now-row"))
    })
    expect(screen.getByText(en["colotaServer.syncStarted"])).toBeTruthy()

    await act(async () => {
      DeviceEventEmitter.emit("onColotaSync", {})
    })
    expect(screen.queryByText(en["colotaServer.syncStarted"])).toBeNull()
  })

  // Every step ends in a button under a field; without this the first tap only closes the keyboard.
  it("takes a tap on a button while the keyboard is up", async () => {
    const screen = await renderScreen()

    expect(screen.UNSAFE_getByType(ScrollView).props.keyboardShouldPersistTaps).toBe("handled")
  })

  describe("live location", () => {
    const hourFromNow = () => Math.floor(Date.now() / 1000) + 3600
    const live = (id: string) => ({ id, url: `${server}/#live=${id}.key`, createdAt: 1, endsAt: hourFromNow() })
    let shareSpy: jest.SpyInstance

    beforeEach(() => {
      mockHasAccount.mockResolvedValue(true)
      shareSpy = jest.spyOn(Share, "share").mockResolvedValue({ action: "sharedAction", activityType: undefined })
    })

    async function renderOwn() {
      const screen = await renderScreen()
      await waitFor(() => expect(screen.getByTestId("share-live-btn")).toBeTruthy())
      return screen
    }

    async function choose(screen: Awaited<ReturnType<typeof renderScreen>>, row: string) {
      fireEvent.press(screen.getByTestId("share-live-btn"))
      await act(async () => fireEvent.press(screen.getByTestId(row)))
    }

    it("shares a link for the chosen time and starts tracking, because the link shows only what the phone records", async () => {
      const shared = live("a")
      mockCreateLiveLink.mockResolvedValue(shared)
      const screen = await renderOwn()
      mockGetLiveLinks.mockResolvedValue([shared])

      fireEvent.press(screen.getByTestId("share-live-btn"))
      // The owner learns before choosing that the link ignores Sync only on.
      expect(screen.getByText(en["colotaServer.live.choose.message"])).toBeTruthy()
      await act(async () => fireEvent.press(screen.getByTestId("live-for-8h")))

      expect(screen.queryByTestId("live-for-8h")).toBeNull()
      expect(mockCreateLiveLink).toHaveBeenCalledWith(8)
      expect(mockStartTracking).toHaveBeenCalledTimes(1)
      expect(shareSpy).toHaveBeenCalledWith({ message: shared.url })
      expect(screen.getByText(/^Until /)).toBeTruthy()
    })

    // Cancel in a column of durations would read as a fourth one.
    it("offers the durations as rows that share, with Cancel the dialog's one button", async () => {
      const screen = await renderOwn()
      fireEvent.press(screen.getByTestId("share-live-btn"))

      const rows = screen.getAllByTestId(/^live-for-/)
      expect(rows.map((row) => row.props.testID)).toEqual(["live-for-1h", "live-for-8h", "live-for-24h"])
      for (const row of rows) expect(within(row).getByTestId("icon-Share2")).toBeTruthy()
      const footer = within(screen.getByTestId("dialog-footer"))
      expect(footer.getByTestId("live-cancel-btn")).toBeTruthy()
      expect(footer.getByText(en["common.cancel"])).toBeTruthy()
      expect(footer.queryAllByTestId(/^live-for-/)).toHaveLength(0)
    })

    it("leaves running tracking alone and asks the server nothing when the owner cancels", async () => {
      mockTracking = true
      mockCreateLiveLink.mockResolvedValue(live("a"))
      const screen = await renderOwn()

      await choose(screen, "live-cancel-btn")
      expect(screen.queryByTestId("live-for-1h")).toBeNull()
      expect(mockCreateLiveLink).not.toHaveBeenCalled()

      await choose(screen, "live-for-1h")
      expect(mockCreateLiveLink).toHaveBeenCalledWith(1)
      expect(mockStartTracking).not.toHaveBeenCalled()
    })

    // A reason outside its block reads as a note on Unpair, the next thing down.
    it("says why it can't share while offline mode is on, inside the live location block", async () => {
      mockOffline = true
      const screen = await renderOwn()
      expect(screen.getByTestId("share-live-btn")).toBeDisabled()
      expect(within(screen.getByTestId("live-section")).getByText(en["colotaServer.live.offline"])).toBeTruthy()
    })

    it("tells the owner what the server answered, and shares nothing", async () => {
      const screen = await renderOwn()

      // Another phone of the account may have started links meanwhile.
      mockCreateLiveLink.mockRejectedValueOnce(Object.assign(new Error("409"), { code: "E_REFUSED" }))
      await choose(screen, "live-for-1h")
      expect(mockShowAlert).toHaveBeenLastCalledWith(en["common.error"], en["colotaServer.live.full"], "error")

      mockCreateLiveLink.mockRejectedValueOnce(Object.assign(new Error("0"), { code: "E_RETRY" }))
      await choose(screen, "live-for-1h")
      expect(mockShowAlert).toHaveBeenLastCalledWith(en["common.error"], en["colotaServer.err.offline"], "error")

      expect(shareSpy).not.toHaveBeenCalled()
      expect(mockStartTracking).not.toHaveBeenCalled()
    })

    it("shares a running link again and ends it only after the owner confirms", async () => {
      const shared = live("a")
      mockGetLiveLinks.mockResolvedValue([shared])
      const screen = await renderOwn()
      await waitFor(() => expect(screen.getByTestId("live-a")).toBeTruthy())

      await act(async () => fireEvent.press(screen.getByTestId("live-a")))
      expect(shareSpy).toHaveBeenCalledWith({ message: shared.url })

      mockShowConfirm.mockResolvedValueOnce(false)
      await act(async () => fireEvent.press(screen.getByTestId("end-live-a")))
      expect(mockEndLiveLink).not.toHaveBeenCalled()

      mockShowConfirm.mockResolvedValueOnce(true)
      mockGetLiveLinks.mockResolvedValue([])
      await act(async () => fireEvent.press(screen.getByTestId("end-live-a")))
      expect(mockEndLiveLink).toHaveBeenCalledWith("a")
      expect(screen.queryByTestId("live-a")).toBeNull()
      expect(screen.getByText(en["colotaServer.live.none"])).toBeTruthy()
      expect(screen.getByText(en["colotaServer.live.hint"])).toBeTruthy()
    })
  })

  describe("browser access", () => {
    const refused = (status: string) => Object.assign(new Error(status), { code: "E_REFUSED" })

    function deferred<T>() {
      let resolve: (value: T) => void = () => {}
      const promise = new Promise<T>((done) => (resolve = done))
      return { promise, resolve }
    }

    async function renderOwn() {
      mockHasAccount.mockResolvedValue(true)
      mockHasWrappedKey.mockResolvedValue(false)
      const screen = await renderScreen()
      await waitFor(() => expect(screen.getByTestId("browser-password")).toBeTruthy())
      return screen
    }

    async function passWordCheck(opened?: Awaited<ReturnType<typeof renderScreen>>) {
      jest
        .spyOn(Math, "random")
        .mockReturnValueOnce(0)
        .mockReturnValueOnce(1 / 24)
        .mockReturnValueOnce(2 / 24)
      if (opened) await act(async () => fireEvent.press(opened.getByTestId("create-btn")))
      const screen = opened ?? (await createAccount())
      fireEvent.press(screen.getByTestId("reveal-btn"))
      fireEvent.press(screen.getByTestId("written-btn"))
      fireEvent.changeText(screen.getByTestId("check-input-0"), "word1")
      fireEvent.changeText(screen.getByTestId("check-input-1"), "word2")
      fireEvent.changeText(screen.getByTestId("check-input-2"), "word3")
      fireEvent.press(screen.getByTestId("check-btn"))
      return screen
    }

    it("asks for it right after a new account's word check, waiting until the server says it has none", async () => {
      // Before the server took the card the phone can't ask it.
      mockHasWrappedKey.mockResolvedValue(null)
      const screen = await passWordCheck()
      expect(within(screen.getByTestId("browser-waiting")).getByText("colota.example.org")).toBeTruthy()
      expect(screen.getByText(en["colotaServer.browser.hint"])).toBeTruthy()
      expect(screen.queryByTestId("browser-password")).toBeNull()
      expect(screen.queryByTestId("show-words-row")).toBeNull()

      mockHasWrappedKey.mockResolvedValue(false)
      await act(async () => DeviceEventEmitter.emit("onColotaSync", {}))
      expect(screen.queryByTestId("browser-waiting")).toBeNull()
      expect(screen.getByText(en["colotaServer.browser.hint"])).toBeTruthy()

      fireEvent.changeText(screen.getByTestId("browser-password"), "correct horse battery")
      mockTurnOnBrowserReading.mockResolvedValue(undefined)
      await act(async () => fireEvent.press(screen.getByTestId("browser-set-up-btn")))

      expect(mockTurnOnBrowserReading).toHaveBeenCalledWith("correct horse battery", en["colotaServer.unlock"])
      expect(screen.getByTestId("show-words-row")).toBeTruthy()
      expect(screen.queryByTestId("browser-password")).toBeNull()
    })

    it("keeps asking for the password when the connection drops while the first upload runs", async () => {
      mockHasWrappedKey.mockResolvedValue(false)
      const screen = await passWordCheck()
      fireEvent.changeText(screen.getByTestId("browser-password"), "correct horse")

      mockHasWrappedKey.mockRejectedValue(refused("0"))
      await act(async () => DeviceEventEmitter.emit("onColotaSync", {}))

      expect(screen.queryByTestId("browser-waiting")).toBeNull()
      expect(screen.getByTestId("browser-password").props.value).toBe("correct horse")
    })

    it("lets the owner skip it after the word check, then asks on the card once the server has none", async () => {
      mockHasWrappedKey.mockResolvedValue(null)
      const screen = await passWordCheck()

      mockHasWrappedKey.mockResolvedValue(false)
      await act(async () => fireEvent.press(screen.getByTestId("browser-skip-btn")))

      expect(screen.getByTestId("show-words-row")).toBeTruthy()
      expect(screen.queryByTestId("browser-skip-btn")).toBeNull()
      expect(screen.getByTestId("browser-set-up-btn")).toBeTruthy()
      expect(mockTurnOnBrowserReading).not.toHaveBeenCalled()
    })

    it("asks whenever the server holds no wrapped key, as after a password reset, and stops once it is set up", async () => {
      const screen = await renderOwn()
      expect(screen.getByText(en["colotaServer.browser.hint"])).toBeTruthy()
      expect(screen.getByTestId("browser-set-up-btn").props.accessibilityState?.disabled).toBe(true)

      fireEvent.changeText(screen.getByTestId("browser-password"), "correct horse battery")
      mockTurnOnBrowserReading.mockResolvedValue(undefined)
      await act(async () => fireEvent.press(screen.getByTestId("browser-set-up-btn")))

      expect(mockTurnOnBrowserReading).toHaveBeenCalledWith("correct horse battery", en["colotaServer.unlock"])
      expect(screen.queryByTestId("browser-password")).toBeNull()
    })

    it("asks nothing while the server holds the key or can't say, since only the server knows it", async () => {
      mockHasAccount.mockResolvedValue(true)
      for (const answer of [
        () => Promise.resolve(true),
        () => Promise.resolve(null),
        () => Promise.reject(refused("403"))
      ]) {
        mockHasWrappedKey.mockImplementationOnce(answer)
        const screen = await renderScreen()
        await waitFor(() => expect(mockHasWrappedKey).toHaveBeenCalled())
        await act(async () => {})
        expect(screen.getByTestId("sync-now-row")).toBeTruthy()
        expect(screen.queryByTestId("browser-password")).toBeNull()
        screen.unmount()
        mockHasWrappedKey.mockClear()
      }
      expect(mockShowAlert).not.toHaveBeenCalled()
    })

    it("drops an answer that lands after Set up, so the card doesn't come back", async () => {
      const screen = await renderOwn()
      const late = deferred<boolean>()
      mockHasWrappedKey.mockReturnValueOnce(late.promise)
      await act(async () => DeviceEventEmitter.emit("onColotaSync", {}))

      fireEvent.changeText(screen.getByTestId("browser-password"), "correct horse battery")
      mockTurnOnBrowserReading.mockResolvedValue(undefined)
      await act(async () => fireEvent.press(screen.getByTestId("browser-set-up-btn")))
      await act(async () => late.resolve(false))

      expect(screen.queryByTestId("browser-password")).toBeNull()
    })

    it("drops an answer for the account before unpairing, so a new account waits for its own", async () => {
      mockHasAccount.mockResolvedValue(true)
      const old = deferred<boolean>()
      mockHasWrappedKey.mockReturnValueOnce(old.promise)
      const screen = await renderScreen()
      await waitFor(() => expect(screen.getByTestId("unpair-btn")).toBeTruthy())

      mockHasAccount.mockResolvedValue(false)
      mockShowChoice.mockResolvedValueOnce(1)
      await act(async () => fireEvent.press(screen.getByTestId("unpair-btn")))
      await waitFor(() => expect(screen.getByTestId("create-btn")).toBeTruthy())

      mockHasWrappedKey.mockReturnValue(new Promise(() => {}))
      await passWordCheck(screen)
      await act(async () => old.resolve(false))

      expect(screen.getByTestId("browser-waiting")).toBeTruthy()
      expect(screen.queryByTestId("browser-password")).toBeNull()
    })

    it("says on the field when the password is wrong, was just changed or tried too often, with the real wait", async () => {
      const screen = await renderOwn()
      fireEvent.changeText(screen.getByTestId("browser-password"), "wrong password")

      mockTurnOnBrowserReading.mockRejectedValueOnce(refused("403"))
      await act(async () => fireEvent.press(screen.getByTestId("browser-set-up-btn")))
      expect(screen.getByText(en["colotaServer.browser.err.wrong"])).toBeTruthy()

      mockTurnOnBrowserReading.mockRejectedValueOnce(refused("409"))
      await act(async () => fireEvent.press(screen.getByTestId("browser-set-up-btn")))
      expect(screen.getByText(en["colotaServer.browser.err.changed"])).toBeTruthy()

      mockTurnOnBrowserReading.mockRejectedValueOnce(Object.assign(new Error("790"), { code: "E_RATE_LIMITED" }))
      await act(async () => fireEvent.press(screen.getByTestId("browser-set-up-btn")))
      expect(screen.getByText("Too many attempts. Try again in 14 min.")).toBeTruthy()

      const noWait = Object.assign(new Error("Too many attempts"), { code: "E_RATE_LIMITED" })
      mockTurnOnBrowserReading.mockRejectedValueOnce(noWait)
      await act(async () => fireEvent.press(screen.getByTestId("browser-set-up-btn")))
      expect(screen.getByText(en["colotaServer.browser.err.limitedLater"])).toBeTruthy()
      expect(mockShowAlert).not.toHaveBeenCalled()
      expect(screen.getByTestId("browser-password")).toBeTruthy()
    })

    it("stays quiet when the owner cancels the unlock but says why it didn't work otherwise", async () => {
      const screen = await renderOwn()
      fireEvent.changeText(screen.getByTestId("browser-password"), "correct horse battery")

      mockTurnOnBrowserReading.mockRejectedValueOnce(Object.assign(new Error(""), { code: "E_CANCELLED" }))
      await act(async () => fireEvent.press(screen.getByTestId("browser-set-up-btn")))
      expect(mockShowAlert).not.toHaveBeenCalled()

      mockTurnOnBrowserReading.mockRejectedValueOnce(Object.assign(new Error("0"), { code: "E_RETRY" }))
      await act(async () => fireEvent.press(screen.getByTestId("browser-set-up-btn")))
      expect(mockShowAlert).toHaveBeenCalledWith(en["common.error"], en["colotaServer.err.offline"], "error")
    })
  })

  describe("unpairing", () => {
    const [showWords, unpair, cancel] = [0, 1, 2]

    async function renderOwn() {
      mockHasAccount.mockResolvedValue(true)
      const screen = await renderScreen()
      await waitFor(() => expect(screen.getByTestId("unpair-btn")).toBeTruthy())
      return screen
    }

    it("shows a phone the server no longer accepts why, and offers to unpair instead of syncing", async () => {
      mockPairingState.mockResolvedValue({ state: "removed", email: null })
      mockHasAccount.mockResolvedValue(true)
      const screen = await renderScreen()
      await waitFor(() => expect(screen.getByText(en["colotaServer.removed"])).toBeTruthy())

      // The Settings row leading here tints this state error, so the screen can't say it in grey.
      const line = screen.getByTestId("removed-line")
      expect(line.props.iconColor).toBe(lightColors.error)
      expect(within(line).getByText(en["colotaServer.status.removed"])).toBeTruthy()
      expect(screen.getByTestId("unpair-btn")).toBeTruthy()
      expect(screen.queryByTestId("sync-now-row")).toBeNull()
    })

    it("offers a removed phone without an account no way to create or take one over", async () => {
      mockPairingState.mockResolvedValue({ state: "removed", email: null })
      const screen = await renderScreen()
      await waitFor(() => expect(screen.getByText(en["colotaServer.removed"])).toBeTruthy())

      expect(screen.queryByTestId("create-btn")).toBeNull()
      expect(screen.getByTestId("unpair-btn")).toBeTruthy()
    })

    it("shows the account without waiting for the server, so an offline phone opens at once", async () => {
      mockHasAccount.mockResolvedValue(true)
      mockPairingState.mockReturnValue(new Promise(() => {}))
      const screen = await renderScreen()
      await waitFor(() => expect(screen.getByTestId("sync-now-row")).toBeTruthy())
    })

    it("shows a phone with an account why sync stopped, and reads it again after each pass", async () => {
      mockGetStatus.mockResolvedValue({
        uploadedAt: null,
        failure: "refused",
        httpStatus: 409,
        held: {}
      })
      const screen = await renderOwn()
      const stopped = "Refused by the server (409). Nothing uploaded yet"
      await waitFor(() => expect(screen.getByText(stopped)).toBeTruthy())
      // A row's sub is always grey, so the glyph carries the status's tone.
      expect(screen.getByTestId("sync-now-row").props.iconColor).toBe(lightColors.error)

      mockGetStatus.mockResolvedValue({
        uploadedAt: null,
        failure: null,
        httpStatus: null,
        held: {}
      })
      await act(async () => DeviceEventEmitter.emit("onColotaSync", {}))

      expect(screen.queryByText(stopped)).toBeNull()
      expect(screen.getByText(en["colotaServer.status.noUpload"])).toBeTruthy()
      expect(screen.getByTestId("sync-now-row").props.iconColor).toBeUndefined()
    })

    it("tells a removed phone only why it was removed, not a second stop line", async () => {
      mockPairingState.mockResolvedValue({ state: "removed", email: null })
      mockHasAccount.mockResolvedValue(true)
      mockGetStatus.mockResolvedValue({
        uploadedAt: null,
        failure: "refused",
        httpStatus: 401,
        held: {}
      })
      const screen = await renderScreen()
      await waitFor(() => expect(screen.getByText(en["colotaServer.removed"])).toBeTruthy())

      expect(screen.queryByText("Removed from the server. Nothing uploaded yet")).toBeNull()
    })

    it("asks an app the server finds too old to update, and still lets it sync, show its words and unpair", async () => {
      mockPairingState.mockResolvedValue({ state: "outdated", email: "anna@example.com" })
      const screen = await renderOwn()
      await waitFor(() => expect(screen.getByText(en["colotaServer.outdated"])).toBeTruthy())

      expect(screen.getByTestId("outdated-line").props.iconColor).toBe(lightColors.warning)
      expect(screen.getByTestId("sync-now-row")).toBeTruthy()
      expect(screen.getByTestId("show-words-row")).toBeTruthy()
      expect(screen.getByTestId("unpair-btn")).toBeTruthy()
    })

    it("keeps the update card off the recovery words, which need the whole screen", async () => {
      mockPairingState.mockResolvedValue({ state: "outdated", email: "anna@example.com" })
      const screen = await renderOwn()
      await waitFor(() => expect(screen.getByTestId("outdated-line")).toBeTruthy())

      await act(async () => {
        fireEvent.press(screen.getByTestId("show-words-row"))
      })

      expect(screen.queryByTestId("outdated-line")).toBeNull()
    })

    it("treats no answer as still paired, so an offline phone is never told it was removed", async () => {
      mockPairingState.mockRejectedValue(Object.assign(new Error("0"), { code: "E_RETRY" }))
      const screen = await renderOwn()
      expect(screen.queryByText(en["colotaServer.removed"])).toBeNull()
      expect(screen.getByTestId("sync-now-row")).toBeTruthy()
    })

    it("shows the server's address in place of the account while the server gives no answer", async () => {
      mockPairingState.mockRejectedValue(Object.assign(new Error("0"), { code: "E_RETRY" }))
      const screen = await renderOwn()
      expect(within(screen.getByTestId("server-line")).getByText(server)).toBeTruthy()
    })

    it("offers the words before deleting them and unpairs only on Unpair", async () => {
      const screen = await renderOwn()

      mockShowChoice.mockResolvedValueOnce(showWords)
      await act(async () => fireEvent.press(screen.getByTestId("unpair-btn")))
      expect(mockShowChoice).toHaveBeenCalledWith(
        expect.objectContaining({ message: en["colotaServer.unpair.message"] })
      )
      expect(mockShowWords).toHaveBeenCalledWith(en["colotaServer.unlock"])
      expect(mockUnpair).not.toHaveBeenCalled()
      fireEvent.press(screen.getByTestId("done-btn"))

      mockShowChoice.mockResolvedValueOnce(cancel)
      await act(async () => fireEvent.press(screen.getByTestId("unpair-btn")))
      expect(mockUnpair).not.toHaveBeenCalled()

      mockGetServer.mockResolvedValue(null)
      mockShowChoice.mockResolvedValueOnce(unpair)
      await act(async () => fireEvent.press(screen.getByTestId("unpair-btn")))
      expect(mockUnpair).toHaveBeenCalledTimes(1)
      expect(mockShowAlert).not.toHaveBeenCalled()
      await waitFor(() => expect(screen.getByTestId("link-input")).toBeTruthy())
    })

    it("asks a phone without words only to confirm, since there is nothing to save", async () => {
      const screen = await renderScreen()
      await waitFor(() => expect(screen.getByTestId("unpair-btn")).toBeTruthy())

      mockShowConfirm.mockResolvedValueOnce(false)
      await act(async () => fireEvent.press(screen.getByTestId("unpair-btn")))
      expect(mockShowConfirm).toHaveBeenCalledWith(
        expect.objectContaining({ message: en["colotaServer.unpair.messageNoWords"], destructive: true })
      )
      expect(mockShowChoice).not.toHaveBeenCalled()
      expect(mockUnpair).not.toHaveBeenCalled()

      mockShowConfirm.mockResolvedValueOnce(true)
      await act(async () => fireEvent.press(screen.getByTestId("unpair-btn")))
      expect(mockUnpair).toHaveBeenCalledTimes(1)
    })

    it("tells the owner to remove the phone in the browser when the server didn't confirm", async () => {
      mockUnpair.mockResolvedValue(false)
      const screen = await renderOwn()
      mockGetServer.mockResolvedValue(null)
      mockShowChoice.mockResolvedValueOnce(unpair)

      await act(async () => fireEvent.press(screen.getByTestId("unpair-btn")))

      expect(mockShowAlert).toHaveBeenCalledWith(
        en["colotaServer.unpair.done"],
        en["colotaServer.unpair.unconfirmed"],
        "info"
      )
      await waitFor(() => expect(screen.getByTestId("link-input")).toBeTruthy())
    })

    it("opens one dialog for two quick taps, so the phone isn't unpaired twice", async () => {
      const screen = await renderOwn()
      let answer: (choice: number) => void = () => {}
      mockShowChoice.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)))

      fireEvent.press(screen.getByTestId("unpair-btn"))
      fireEvent.press(screen.getByTestId("unpair-btn"))
      await act(async () => answer(unpair))

      expect(mockShowChoice).toHaveBeenCalledTimes(1)
      expect(mockUnpair).toHaveBeenCalledTimes(1)
    })
  })
})
