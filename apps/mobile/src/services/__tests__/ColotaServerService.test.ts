const mockAccountKeys = jest.fn()
const mockLive = { createLiveLink: jest.fn(), getLiveLinks: jest.fn(), endLiveLink: jest.fn(), endLiveLinks: jest.fn() }
const mockSyncNow = jest.fn()
const mockHideFromRecents = jest.fn()
const mockMoveToTrash = jest.fn()
const mockPlaces = { pullPlaces: jest.fn(), storePlaces: jest.fn(), keepSyncedPlaces: jest.fn() }
const mockLayers = { getMapLayers: jest.fn(), refreshMapLayers: jest.fn(), pickMapLayer: jest.fn() }
jest.mock("react-native", () => ({
  NativeModules: {
    ColotaServerModule: {
      accountKeys: () => mockAccountKeys(),
      syncNow: () => mockSyncNow(),
      hideFromRecents: (hide: boolean) => mockHideFromRecents(hide),
      moveToTrash: (kind: string, ranges: unknown) => mockMoveToTrash(kind, ranges),
      createLiveLink: (hours: number) => mockLive.createLiveLink(hours),
      getLiveLinks: () => mockLive.getLiveLinks(),
      endLiveLink: (id: string) => mockLive.endLiveLink(id),
      endLiveLinks: () => mockLive.endLiveLinks(),
      getMapLayers: () => mockLayers.getMapLayers(),
      refreshMapLayers: () => mockLayers.refreshMapLayers(),
      pickMapLayer: (id: string | null) => mockLayers.pickMapLayer(id),
      pullPlaces: () => mockPlaces.pullPlaces(),
      storePlaces: (version: number, list: string) => mockPlaces.storePlaces(version, list),
      keepSyncedPlaces: (version: number, list: string) => mockPlaces.keepSyncedPlaces(version, list)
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

it("starts a sync through the module and passes a refused start on, so the screen can say so", async () => {
  mockSyncNow.mockResolvedValueOnce(null).mockRejectedValueOnce(Object.assign(new Error("no"), { code: "E_SYNC" }))

  await expect(ColotaServerService.syncNow()).resolves.toBeNull()
  await expect(ColotaServerService.syncNow()).rejects.toMatchObject({ code: "E_SYNC" })
})

it("hands the Recents switch to the module as it is, so the words page can turn its picture off and on again", () => {
  ColotaServerService.hideFromRecents(true)
  ColotaServerService.hideFromRecents(false)

  expect(mockHideFromRecents.mock.calls).toEqual([[true], [false]])
})

it("hands deleted trips to the module as they are and passes a failure on, so the screen can say so", async () => {
  const ranges = [{ start: 1, end: 2 }]
  mockMoveToTrash.mockResolvedValueOnce(3).mockRejectedValueOnce(Object.assign(new Error("no"), { code: "E_TRASH" }))

  await expect(ColotaServerService.moveToTrash("trip", ranges)).resolves.toBe(3)
  expect(mockMoveToTrash).toHaveBeenCalledWith("trip", ranges)
  await expect(ColotaServerService.moveToTrash("trip", ranges)).rejects.toMatchObject({ code: "E_TRASH" })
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

it("hands the places calls to the module as they are, a refusal included, which the sync reads as a conflict", async () => {
  const pulled = { version: 3, list: '{"places":[]}', syncedVersion: 2, synced: null }
  mockPlaces.pullPlaces.mockResolvedValueOnce(pulled).mockResolvedValueOnce(null)
  await expect(ColotaServerService.pullPlaces()).resolves.toBe(pulled)
  await expect(ColotaServerService.pullPlaces()).resolves.toBeNull()

  mockPlaces.storePlaces.mockResolvedValueOnce(4)
  await expect(ColotaServerService.storePlaces(3, "{}")).resolves.toBe(4)
  expect(mockPlaces.storePlaces).toHaveBeenCalledWith(3, "{}")
  mockPlaces.storePlaces.mockRejectedValueOnce(Object.assign(new Error("409"), { code: "E_REFUSED" }))
  await expect(ColotaServerService.storePlaces(3, "{}")).rejects.toMatchObject({ code: "E_REFUSED", message: "409" })

  await ColotaServerService.keepSyncedPlaces(4, "{}")
  expect(mockPlaces.keepSyncedPlaces).toHaveBeenCalledWith(4, "{}")
})

it("hands the map layers calls to the module, a pick by its ID and the basemap as null", async () => {
  const stored = { layers: "[]", picked: null }
  mockLayers.getMapLayers.mockResolvedValueOnce(stored)
  await expect(ColotaServerService.getMapLayers()).resolves.toBe(stored)
  mockLayers.refreshMapLayers.mockResolvedValueOnce(null)
  await expect(ColotaServerService.refreshMapLayers()).resolves.toBeNull()

  mockLayers.pickMapLayer.mockResolvedValue(stored)
  await ColotaServerService.pickMapLayer("a")
  await ColotaServerService.pickMapLayer(null)
  expect(mockLayers.pickMapLayer.mock.calls).toEqual([["a"], [null]])
})
