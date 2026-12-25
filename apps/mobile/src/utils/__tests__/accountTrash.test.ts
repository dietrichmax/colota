import ColotaServerService from "../../services/ColotaServerService"
import { deletesToTrash } from "../accountTrash"

jest.mock("../../services/ColotaServerService", () => ({ __esModule: true, default: { getStatus: jest.fn() } }))
jest.mock("../logger", () => ({ logger: { error: jest.fn() } }))

const status = { uploadedAt: 1, failure: null, httpStatus: null, held: {} }

describe("deletesToTrash", () => {
  it.each([
    ["without an account", null, false],
    ["on the recording phone", status, true],
    ["on a phone that is offline", { ...status, failure: "retry", httpStatus: 0 }, true],
    ["when the server refused something else", { ...status, failure: "refused", httpStatus: 400 }, true],
    ["on a phone the server no longer takes", { ...status, failure: "refused", httpStatus: 401 }, false],
    ["on a phone that no longer records for the account", { ...status, failure: "refused", httpStatus: 403 }, false],
    ["on a phone whose account the server refused", { ...status, failure: "refused", httpStatus: 409 }, false],
    ["on a phone without the account's keys", { ...status, failure: "other_keys" }, false]
  ])("%s", async (_, read, expected) => {
    ;(ColotaServerService.getStatus as jest.Mock).mockResolvedValue(read)

    await expect(deletesToTrash()).resolves.toBe(expected)
  })

  it("deletes from this phone only when the status can't be read", async () => {
    ;(ColotaServerService.getStatus as jest.Mock).mockRejectedValue(new Error("db"))

    await expect(deletesToTrash()).resolves.toBe(false)
  })
})
