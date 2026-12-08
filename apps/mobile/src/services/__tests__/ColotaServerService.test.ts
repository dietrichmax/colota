const mockAccountKeys = jest.fn()
jest.mock("react-native", () => ({
  NativeModules: { ColotaServerModule: { accountKeys: () => mockAccountKeys() } }
}))

import ColotaServerService from "../ColotaServerService"

// The screen asks for the password while the server holds no wrapped seed and waits while the account has no keys.
it("reads whether the server holds the wrapped seed from the account's keys, null before it has any", async () => {
  mockAccountKeys.mockResolvedValueOnce({ wrappedKey: true })
  await expect(ColotaServerService.hasWrappedKey()).resolves.toBe(true)

  mockAccountKeys.mockResolvedValueOnce({ wrappedKey: false })
  await expect(ColotaServerService.hasWrappedKey()).resolves.toBe(false)

  mockAccountKeys.mockResolvedValueOnce(null)
  await expect(ColotaServerService.hasWrappedKey()).resolves.toBeNull()

  mockAccountKeys.mockRejectedValueOnce(Object.assign(new Error("0"), { code: "E_RETRY" }))
  await expect(ColotaServerService.hasWrappedKey()).rejects.toMatchObject({ code: "E_RETRY" })
})
