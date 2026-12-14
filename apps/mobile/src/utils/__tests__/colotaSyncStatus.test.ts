import { lightColors } from "@colota/shared"
import { describeSyncStatus, syncTint } from "../colotaSyncStatus"
import { loadDisplayPreferences } from "../geo"
import type { SyncStatus } from "../../services/ColotaServerService"

const mockGetSetting = jest.fn()
jest.mock("../../services/NativeLocationService", () => ({
  __esModule: true,
  default: { getSetting: (...args: string[]) => mockGetSetting(...args) }
}))

beforeAll(async () => {
  mockGetSetting.mockImplementation((key: string) => Promise.resolve(key === "timeFormat" ? "24h" : ""))
  await loadDisplayPreferences()
})

const NOW = new Date(2026, 8, 9, 15, 0, 0)
const TODAY_14_02 = new Date(2026, 8, 9, 14, 2, 0).getTime() / 1000

const fine: SyncStatus = { uploadedAt: TODAY_14_02, failure: null, httpStatus: null, held: {} }

describe("describeSyncStatus", () => {
  it("says when the server last stored something while nothing stops sync", () => {
    expect(describeSyncStatus(fine, NOW)).toEqual({ text: "Last upload 14:02", tone: "info" })
    expect(describeSyncStatus({ ...fine, uploadedAt: null }, NOW).text).toBe("Nothing uploaded yet")
  })

  it("names a stop that waits for the user as an error, the last upload after it", () => {
    expect(describeSyncStatus({ ...fine, failure: "refused", httpStatus: 401 }, NOW)).toEqual({
      text: "Removed from the server. Last upload 14:02",
      tone: "error"
    })
    expect(describeSyncStatus({ ...fine, failure: "refused", httpStatus: 409 }, NOW).text).toBe(
      "Refused by the server (409). Last upload 14:02"
    )
    expect(describeSyncStatus({ ...fine, failure: "other_keys" }, NOW)).toEqual({
      text: "Synced data is from another phone. Last upload 14:02",
      tone: "error"
    })
    expect(describeSyncStatus({ ...fine, failure: "history" }, NOW)).toEqual({
      text: "Some server history doesn't match, new points still upload. Last upload 14:02",
      tone: "error"
    })
    expect(describeSyncStatus({ ...fine, held: { invalid: 1, overlap: 2 } }, NOW)).toEqual({
      text: "3 days refused. Last upload 14:02",
      tone: "error"
    })
  })

  it("words what the phone retries by itself as a warning", () => {
    expect(describeSyncStatus({ ...fine, failure: "retry", httpStatus: 503 }, NOW)).toEqual({
      text: "Upload failed, retrying. Last upload 14:02",
      tone: "warning"
    })
    expect(describeSyncStatus({ ...fine, failure: "rate_limited" }, NOW)).toEqual({
      text: "Too many uploads, retrying later. Last upload 14:02",
      tone: "warning"
    })
    expect(describeSyncStatus({ ...fine, held: { over_quota: 1 } }, NOW)).toEqual({
      text: "1 day waits for server space. Last upload 14:02",
      tone: "warning"
    })
    expect(describeSyncStatus({ ...fine, held: { out_of_range: 2 } }, NOW)).toEqual({
      text: "2 days wait: phone clock is off. Last upload 14:02",
      tone: "warning"
    })
  })

  it("puts what only the user can fix before what the phone retries", () => {
    const both: SyncStatus = { ...fine, failure: "retry", httpStatus: 0, held: { over_quota: 4, invalid: 1 } }
    expect(describeSyncStatus(both, NOW).text).toBe("1 day refused. Last upload 14:02")
    expect(describeSyncStatus({ ...both, failure: "refused", httpStatus: 401 }, NOW).text).toBe(
      "Removed from the server. Last upload 14:02"
    )
  })
})

// The Colota Server screen and its Settings row tint the same glyph; one rule keeps them from disagreeing.
describe("syncTint", () => {
  it("tints only a line that asks for attention, and leaves the row's own colour otherwise", () => {
    expect(syncTint("error", lightColors)).toBe(lightColors.error)
    expect(syncTint("warning", lightColors)).toBe(lightColors.warning)
    expect(syncTint("info", lightColors)).toBeUndefined()
    expect(syncTint(undefined, lightColors)).toBeUndefined()
  })
})
