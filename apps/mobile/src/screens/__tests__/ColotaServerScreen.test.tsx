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
jest.mock("../../services/ColotaServerService", () => ({
  __esModule: true,
  default: {
    getServer: () => mockGetServer(),
    pair: (server: string, code: string) => mockPair(server, code)
  }
}))

const mockIsValidEndpointProtocol = jest.fn()
jest.mock("../../services/NativeLocationService", () => ({
  __esModule: true,
  default: { isValidEndpointProtocol: (url: string) => mockIsValidEndpointProtocol(url) }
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
})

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
