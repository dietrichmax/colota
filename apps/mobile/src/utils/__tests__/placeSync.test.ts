import { EMPTY_LIST, placeListOf, type PlaceList } from "@colota/shared"

const mockGetPlaces = jest.fn()
const mockSavePlaces = jest.fn()
jest.mock("../../services/NativeLocationService", () => ({
  __esModule: true,
  default: {
    getPlaces: (...args: unknown[]) => mockGetPlaces(...args),
    savePlaces: (...args: unknown[]) => mockSavePlaces(...args)
  }
}))

const mockPull = jest.fn()
const mockStore = jest.fn()
const mockKeep = jest.fn()
jest.mock("../../services/ColotaServerService", () => ({
  __esModule: true,
  default: {
    pullPlaces: (...args: unknown[]) => mockPull(...args),
    storePlaces: (...args: unknown[]) => mockStore(...args),
    keepSyncedPlaces: (...args: unknown[]) => mockKeep(...args)
  }
}))

const mockWarn = jest.fn()
jest.mock("../logger", () => ({ logger: { warn: (...args: unknown[]) => mockWarn(...args) } }))

import { rebased } from "../placeSync"

type Entry = { id: string; name: string; radius?: number; [field: string]: unknown }
const HOME = "AAAAAAAAAAAAAAAAAAAAAA"
const WORK = "BBBBBBBBBBBBBBBBBBBBBA"
const GYM = "CCCCCCCCCCCCCCCCCCCCCA"

const entry = ({ id, name, radius = 50, ...rest }: Entry) => ({
  id,
  name,
  lat: 481_000_000,
  lon: 115_000_000,
  radius,
  added: 1_700_000_000,
  ...rest
})
const text = (...entries: Entry[]) => JSON.stringify({ places: entries.map(entry) })
const list = (...entries: Entry[]) => placeListOf(JSON.parse(text(...entries))) as PlaceList
const names = (result: PlaceList | null) => result?.places.map((place) => place.name)
const savedNames = () => names(placeListOf(JSON.parse(mockSavePlaces.mock.calls.at(-1)[1])))

describe("rebased", () => {
  it("keeps a place the phone didn't touch as the server has it, so a rename in the browser comes through", () => {
    const synced = list({ id: HOME, name: "Home" })
    const merged = rebased(synced, synced, list({ id: HOME, name: "Zuhause" }))
    expect(names(merged)).toEqual(["Zuhause"])
  })

  it("lets a place named, renamed or deleted on the phone since the last sync win over the server's", () => {
    const synced = list({ id: HOME, name: "Home" }, { id: WORK, name: "Work" })
    const local = list({ id: HOME, name: "Home", radius: 100 }, { id: GYM, name: "Gym" })
    const server = list({ id: HOME, name: "Zuhause" }, { id: WORK, name: "Office" })

    const merged = rebased(synced, local, server)

    expect(merged.places.map((place) => [place.name, place.radius])).toEqual([
      ["Home", 100],
      ["Gym", 50]
    ])
  })

  it("joins the phone's places to the account's at the first sync and deletes none", () => {
    const merged = rebased(null, list({ id: HOME, name: "Home" }), list({ id: WORK, name: "Work" }))
    expect(names(merged)).toEqual(["Work", "Home"])
  })

  it("keeps the server's place at the first sync, so a restored backup can't take back a rename made since", () => {
    const local = list({ id: HOME, name: "Home" }, { id: GYM, name: "Gym" })
    const merged = rebased(null, local, list({ id: HOME, name: "Zuhause", radius: 100 }))
    expect(merged.places.map((place) => [place.name, place.radius])).toEqual([
      ["Zuhause", 100],
      ["Gym", 50]
    ])
  })

  it("sends a phone that had nothing synced yet each place as new", () => {
    const merged = rebased(EMPTY_LIST, list({ id: HOME, name: "Home" }), EMPTY_LIST)
    expect(names(merged)).toEqual(["Home"])
  })

  it("keeps what a newer app stored in the server's entry and list", () => {
    const server = placeListOf({ version: 2, places: [entry({ id: HOME, name: "Home", icon: "house" })] })!
    const merged = rebased(list({ id: HOME, name: "Home" }), list({ id: HOME, name: "Zuhause" }), server)
    expect(merged.fields.version).toBe(2)
    expect(merged.entries).toEqual([entry({ id: HOME, name: "Zuhause", icon: "house" })])
  })

  it("is the server's own list when the phone changed nothing, so nothing goes up", () => {
    const synced = list({ id: HOME, name: "Home" })
    const server = list({ id: HOME, name: "Zuhause" }, { id: WORK, name: "Work" })
    expect(rebased(synced, synced, server)).toBe(server)
  })
})

describe("syncPlaces", () => {
  // Each test gets its own module, so no sync or minute carries over from the one before.
  let syncPlaces: typeof import("../placeSync").syncPlaces
  let now = 0

  beforeEach(() => {
    jest.clearAllMocks()
    jest.spyOn(Date, "now").mockImplementation(() => now)
    jest.isolateModules(() => {
      ;({ syncPlaces } = require("../placeSync"))
    })
    mockSavePlaces.mockResolvedValue(true)
    mockKeep.mockResolvedValue(undefined)
  })

  afterEach(() => jest.restoreAllMocks())

  const pulled = (version: number, server: string | null, syncedVersion: number, synced: string | null) => ({
    version,
    list: server,
    syncedVersion,
    synced
  })

  it("asks nothing more on a phone that doesn't record to the account or while sync is off", async () => {
    mockPull.mockResolvedValue(null)
    await expect(syncPlaces()).resolves.toBe(false)
    expect(mockGetPlaces).not.toHaveBeenCalled()
    expect(mockSavePlaces).not.toHaveBeenCalled()
  })

  it("sends the phone's places on the account's at the first sync and keeps what both now hold", async () => {
    const both = text({ id: WORK, name: "Work" }, { id: HOME, name: "Home" })
    mockPull.mockResolvedValue(pulled(2, text({ id: WORK, name: "Work" }), 0, null))
    mockGetPlaces.mockResolvedValue(text({ id: HOME, name: "Home" }))
    mockStore.mockResolvedValue(3)

    await expect(syncPlaces()).resolves.toBe(true)

    expect(mockStore).toHaveBeenCalledWith(2, both)
    expect(mockSavePlaces).toHaveBeenCalledWith(text({ id: HOME, name: "Home" }), both)
    expect(mockKeep).toHaveBeenCalledWith(3, both)
    // The synced list follows the phone's own, or a failed save would take back what the server got.
    expect(mockSavePlaces.mock.invocationCallOrder[0]).toBeLessThan(mockKeep.mock.invocationCallOrder[0])
  })

  it("writes no empty list onto an account without one when the phone has no places either", async () => {
    mockPull.mockResolvedValue(pulled(0, null, 0, null))
    mockGetPlaces.mockResolvedValue(null)

    await expect(syncPlaces()).resolves.toBe(false)

    expect(mockStore).not.toHaveBeenCalled()
    expect(mockSavePlaces).not.toHaveBeenCalled()
  })

  it("brings a browser rename onto the phone without sending anything", async () => {
    const home = text({ id: HOME, name: "Home" })
    const renamed = text({ id: HOME, name: "Zuhause" })
    mockPull.mockResolvedValue(pulled(5, renamed, 4, home))
    mockGetPlaces.mockResolvedValue(home)

    await expect(syncPlaces()).resolves.toBe(true)

    expect(mockStore).not.toHaveBeenCalled()
    expect(mockSavePlaces).toHaveBeenCalledWith(home, renamed)
    expect(mockKeep).toHaveBeenCalledWith(5, renamed)
  })

  it("writes nothing while phone and server hold the list last synced", async () => {
    const home = text({ id: HOME, name: "Home" })
    mockPull.mockResolvedValue(pulled(4, home, 4, home))
    mockGetPlaces.mockResolvedValue(home)

    await expect(syncPlaces()).resolves.toBe(false)

    expect(mockStore).not.toHaveBeenCalled()
    expect(mockSavePlaces).not.toHaveBeenCalled()
    expect(mockKeep).not.toHaveBeenCalled()
  })

  it("merges again on the newer list when another writer stored one in between", async () => {
    const home = text({ id: HOME, name: "Home" })
    mockGetPlaces.mockResolvedValue(text({ id: HOME, name: "Home" }, { id: GYM, name: "Gym" }))
    mockPull
      .mockResolvedValueOnce(pulled(4, home, 4, home))
      .mockResolvedValueOnce(pulled(5, text({ id: HOME, name: "Home" }, { id: WORK, name: "Work" }), 4, home))
    mockStore.mockRejectedValueOnce(Object.assign(new Error("409"), { code: "E_REFUSED" })).mockResolvedValueOnce(6)

    await expect(syncPlaces()).resolves.toBe(true)
    expect(savedNames()).toEqual(["Home", "Work", "Gym"])
    expect(mockStore).toHaveBeenLastCalledWith(5, expect.any(String))
    expect(mockKeep).toHaveBeenCalledTimes(1)
  })

  it("merges again when the phone's list changed during the sync, so the change made meanwhile stays", async () => {
    const home = text({ id: HOME, name: "Home" })
    const renamed = text({ id: HOME, name: "Zuhause" })
    const withGym = text({ id: HOME, name: "Home" }, { id: GYM, name: "Gym" })
    mockPull.mockResolvedValue(pulled(5, renamed, 4, home))
    mockGetPlaces.mockResolvedValueOnce(home).mockResolvedValueOnce(withGym)
    mockSavePlaces.mockResolvedValueOnce(false).mockResolvedValueOnce(true)
    mockStore.mockResolvedValue(6)

    await expect(syncPlaces()).resolves.toBe(true)
    expect(savedNames()).toEqual(["Zuhause", "Gym"])
    expect(mockKeep).toHaveBeenCalledTimes(1)
    expect(mockKeep).toHaveBeenCalledWith(6, text({ id: HOME, name: "Zuhause" }, { id: GYM, name: "Gym" }))
  })

  it("stops before writing anything when the server's list doesn't read, and logs only what failed", async () => {
    mockPull.mockResolvedValue(pulled(5, "{", 4, null))
    mockGetPlaces.mockResolvedValue(text({ id: HOME, name: "Home" }))

    await expect(syncPlaces()).resolves.toBe(false)

    expect(mockStore).not.toHaveBeenCalled()
    expect(mockSavePlaces).not.toHaveBeenCalled()
    expect(mockWarn).toHaveBeenCalledWith("[placeSync] Syncing the places stopped:", "UnreadablePlaces")
  })

  it("keeps the places a rolled back server lost, since the phone didn't delete them", async () => {
    const both = text({ id: HOME, name: "Home" }, { id: WORK, name: "Work" })
    mockPull.mockResolvedValue(pulled(3, text({ id: HOME, name: "Home" }), 5, both))
    mockGetPlaces.mockResolvedValue(both)
    mockStore.mockResolvedValue(4)

    await expect(syncPlaces()).resolves.toBe(false)

    expect(mockStore).toHaveBeenCalledWith(3, both)
    expect(mockSavePlaces).not.toHaveBeenCalled()
    expect(mockKeep).toHaveBeenCalledWith(4, both)
  })

  it("keeps the phone's places when the server names no list, since only a list can say a place was deleted", async () => {
    const both = text({ id: HOME, name: "Home" }, { id: WORK, name: "Work" })
    mockPull.mockResolvedValue(pulled(6, null, 5, both))
    mockGetPlaces.mockResolvedValue(both)
    mockStore.mockResolvedValue(7)

    await expect(syncPlaces()).resolves.toBe(false)

    expect(mockStore).toHaveBeenCalledWith(6, both)
    expect(mockSavePlaces).not.toHaveBeenCalled()
  })

  it("gives up after three rounds when the list keeps changing under it", async () => {
    const home = text({ id: HOME, name: "Home" })
    mockPull.mockResolvedValue(pulled(5, text({ id: HOME, name: "Zuhause" }), 4, home))
    mockGetPlaces.mockResolvedValue(home)
    mockSavePlaces.mockResolvedValue(false)

    await expect(syncPlaces()).resolves.toBe(false)

    expect(mockPull).toHaveBeenCalledTimes(3)
    expect(mockKeep).not.toHaveBeenCalled()
    expect(mockWarn).toHaveBeenCalledWith("[placeSync] The places kept changing while syncing")
  })

  it("passes on any other refusal instead of retrying it", async () => {
    const home = text({ id: HOME, name: "Home" })
    mockPull.mockResolvedValue(pulled(4, null, 0, null))
    mockGetPlaces.mockResolvedValue(home)
    mockStore.mockRejectedValue(Object.assign(new Error("403"), { code: "E_REFUSED" }))

    await expect(syncPlaces()).resolves.toBe(false)
    expect(mockPull).toHaveBeenCalledTimes(1)
    expect(mockWarn).toHaveBeenCalledWith("[placeSync] Syncing the places stopped:", "E_REFUSED")
  })

  it("syncs on focus at most once a minute, but always after a save, once a running sync is done", async () => {
    const home = text({ id: HOME, name: "Home" })
    mockGetPlaces.mockResolvedValue(home)
    mockPull.mockResolvedValue(pulled(4, home, 4, home))

    await syncPlaces()
    now += 59_999
    await syncPlaces()
    expect(mockPull).toHaveBeenCalledTimes(1)

    let release: () => void = () => {}
    mockPull.mockImplementationOnce(() => new Promise((resolve) => (release = () => resolve(pulled(4, home, 4, home)))))
    const running = syncPlaces(true)
    const afterSave = syncPlaces(true)
    release()
    await Promise.all([running, afterSave])
    expect(mockPull).toHaveBeenCalledTimes(3)

    now += 60_000
    await syncPlaces()
    expect(mockPull).toHaveBeenCalledTimes(4)
  })

  it("still runs a sync asked for after a save when the one running stops", async () => {
    const home = text({ id: HOME, name: "Home" })
    mockGetPlaces.mockResolvedValue(home)
    let fail: () => void = () => {}
    mockPull
      .mockImplementationOnce(() => new Promise((_, reject) => (fail = () => reject(new Error("offline")))))
      .mockResolvedValue(pulled(4, home, 4, home))

    const running = syncPlaces()
    const afterSave = syncPlaces(true)
    fail()
    await Promise.all([running, afterSave])

    expect(mockPull).toHaveBeenCalledTimes(2)
  })

  it("says the phone's list changed when any round changed it, so History reads it again", async () => {
    const home = text({ id: HOME, name: "Home" })
    const renamed = text({ id: HOME, name: "Zuhause" })
    mockGetPlaces.mockResolvedValueOnce(home).mockResolvedValue(renamed)
    let release: () => void = () => {}
    mockPull
      .mockImplementationOnce(() => new Promise((resolve) => (release = () => resolve(pulled(5, renamed, 4, home)))))
      .mockResolvedValue(pulled(5, renamed, 5, renamed))

    const focus = syncPlaces()
    const afterSave = syncPlaces(true)
    release()

    await expect(focus).resolves.toBe(true)
    await expect(afterSave).resolves.toBe(true)
    expect(mockPull).toHaveBeenCalledTimes(2)
  })
})
