const mockAccountKeys = jest.fn()
const mockLive = { createLiveLink: jest.fn(), getLiveLinks: jest.fn(), endLiveLink: jest.fn(), endLiveLinks: jest.fn() }
jest.mock("react-native", () => ({
  NativeModules: {
    ColotaServerModule: {
      accountKeys: () => mockAccountKeys(),
      createLiveLink: (hours: number) => mockLive.createLiveLink(hours),
      getLiveLinks: () => mockLive.getLiveLinks(),
      endLiveLink: (id: string) => mockLive.endLiveLink(id),
      endLiveLinks: () => mockLive.endLiveLinks()
    }
  }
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

it("hands the live link calls to the module as they are", async () => {
  const link = { id: "a", url: "https://s/#live=a.k", createdAt: 1, endsAt: 2 }
  mockLive.createLiveLink.mockResolvedValue(link)
  mockLive.getLiveLinks.mockResolvedValue([link])
  await expect(ColotaServerService.createLiveLink(24)).resolves.toBe(link)
  expect(mockLive.createLiveLink).toHaveBeenCalledWith(24)
  await expect(ColotaServerService.getLiveLinks()).resolves.toEqual([link])
  await ColotaServerService.endLiveLink("a")
  expect(mockLive.endLiveLink).toHaveBeenCalledWith("a")
  await ColotaServerService.endLiveLinks()
  expect(mockLive.endLiveLinks).toHaveBeenCalledTimes(1)
})
