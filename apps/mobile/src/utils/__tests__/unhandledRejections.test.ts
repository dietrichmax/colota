import { getLogEntries } from "../logger"
import { describeRejection, logUnhandledRejections } from "../unhandledRejections"

type Options = { allRejections: boolean; onUnhandled: (id: number, reason: unknown) => void }

const globals = globalThis as { __DEV__?: boolean; HermesInternal?: unknown }
const { __DEV__: originalDev, HermesInternal: originalHermes } = globals
const enable = jest.fn<void, [Options]>()

beforeEach(() => {
  enable.mockClear()
  jest.spyOn(console, "error").mockImplementation()
  globals.HermesInternal = { enablePromiseRejectionTracker: enable }
})

afterEach(() => {
  jest.restoreAllMocks()
  globals.__DEV__ = originalDev
  globals.HermesInternal = originalHermes
})

function errorWith(message: string, stack: string, code?: string) {
  return Object.assign(new TypeError(message), { stack }, code ? { code } : {})
}

describe("logUnhandledRejections", () => {
  it("puts a rejection nothing caught into the log of a release build", () => {
    globals.__DEV__ = false
    logUnhandledRejections()

    const options = enable.mock.calls[0][0]
    expect(options.allRejections).toBe(true)
    options.onUnhandled(0, new TypeError("undefined is not a function"))

    const entry = getLogEntries()[getLogEntries().length - 1]
    expect(entry.level).toBe("ERROR")
    expect(entry.message).toContain("[Promise] Unhandled rejection: TypeError: undefined is not a function")
  })

  it("leaves a development build to React Native's own report", () => {
    globals.__DEV__ = true
    logUnhandledRejections()

    expect(enable).not.toHaveBeenCalled()
  })
})

describe("describeRejection", () => {
  it("names the place in the bundle, cut to the first five frames", () => {
    const frames = [1, 2, 3, 4, 5, 6].map((n) => `    at f${n} (address at index.android.bundle:1:${n})`)
    const text = describeRejection(errorWith("no", ["TypeError: no", ...frames].join("\n")))

    expect(text).toContain("TypeError: no at f1 (address at index.android.bundle:1:1)")
    expect(text).toContain("f5")
    expect(text).not.toContain("f6")
  })

  it("keeps a URL out of the log, also where the stack repeats the message", () => {
    const message = "Can't load https://my-server.example/api?token=secret now"
    const text = describeRejection(errorWith(message, `TypeError: ${message}\n    at f (a:1:1)`))

    expect(text).toBe("TypeError: Can't load <url> now at f (a:1:1)")
  })

  it("logs a native error by its code only, because its message can name the server", () => {
    const message = 'Unable to resolve host "my-server.example"'
    const text = describeRejection(errorWith(message, `TypeError: ${message}`, "E_NETWORK"))

    expect(text).toBe("TypeError E_NETWORK")
  })

  it("names the Java class of a native error without a code, not its message", () => {
    const message = 'Exception in HostFunction: Unable to resolve host "my-server.example"'
    const error = Object.assign(errorWith(message, `TypeError: ${message}`), {
      cause: { name: "java.net.UnknownHostException", message }
    })

    expect(describeRejection(error)).toBe("TypeError java.net.UnknownHostException")
  })

  it("says only what kind of value was thrown when it is no error", () => {
    expect(describeRejection("https://my-server.example")).toBe("string")
    expect(describeRejection(undefined)).toBe("undefined")
  })
})
