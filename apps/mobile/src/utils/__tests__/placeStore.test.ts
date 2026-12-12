import { withPlace, type NamedPlace } from "@colota/shared"

const mockGetPlaces = jest.fn()
const mockSavePlaces = jest.fn()
jest.mock("../../services/NativeLocationService", () => ({
  __esModule: true,
  default: {
    getPlaces: (...args: unknown[]) => mockGetPlaces(...args),
    savePlaces: (...args: unknown[]) => mockSavePlaces(...args)
  }
}))

import { changePlaces, readPlaces, UnreadablePlaces } from "../placeStore"

const place = (id: string, name: string): NamedPlace => ({
  id,
  name,
  latitude: 48.1,
  longitude: 11.5,
  radius: 50,
  added: 1_700_000_000
})
const HOME = place("AAAAAAAAAAAAAAAAAAAAAA", "Home")
const WORK = place("BBBBBBBBBBBBBBBBBBBBBA", "Work")
const stored = (...places: NamedPlace[]) =>
  JSON.stringify({
    places: places.map((p) => ({
      id: p.id,
      name: p.name,
      lat: 481_000_000,
      lon: 115_000_000,
      radius: 50,
      added: p.added
    }))
  })

beforeEach(() => {
  jest.clearAllMocks()
  mockSavePlaces.mockResolvedValue(true)
})

describe("readPlaces", () => {
  it("reads no stored list as an empty one, since a phone has none before its first place", async () => {
    mockGetPlaces.mockResolvedValue(null)

    expect((await readPlaces()).places).toEqual([])
  })

  it("reads the stored places", async () => {
    mockGetPlaces.mockResolvedValue(stored(HOME))

    expect((await readPlaces()).places).toEqual([HOME])
  })

  it.each([
    ["text that isn't JSON", "{"],
    ["JSON without a places array", '{"places":5}']
  ])("refuses %s instead of reading it as empty", async (_, text) => {
    mockGetPlaces.mockResolvedValue(text)

    await expect(readPlaces()).rejects.toBeInstanceOf(UnreadablePlaces)
  })
})

describe("changePlaces", () => {
  it("stores the first place against no stored list", async () => {
    mockGetPlaces.mockResolvedValue(null)

    await changePlaces((list) => withPlace(list, HOME))

    expect(mockSavePlaces).toHaveBeenCalledWith(null, stored(HOME))
  })

  it("keeps the fields and entries it doesn't read, so a newer app's additions survive the write", async () => {
    mockGetPlaces.mockResolvedValue('{"places":[{"kind":"area"}],"order":["x"]}')

    await changePlaces((list) => withPlace(list, HOME))

    expect(JSON.parse(mockSavePlaces.mock.calls[0][1])).toEqual({
      places: [{ kind: "area" }, JSON.parse(stored(HOME)).places[0]],
      order: ["x"]
    })
  })

  it("applies the change again to the list that changed in between, so neither write drops the other's place", async () => {
    mockGetPlaces.mockResolvedValueOnce(stored(HOME)).mockResolvedValueOnce(stored(HOME, WORK))
    mockSavePlaces.mockResolvedValueOnce(false).mockResolvedValueOnce(true)
    const OFFICE = place("CCCCCCCCCCCCCCCCCCCCCA", "Office")

    const list = await changePlaces((current) => withPlace(current, OFFICE))

    expect(mockSavePlaces).toHaveBeenLastCalledWith(stored(HOME, WORK), stored(HOME, WORK, OFFICE))
    expect(list.places.map((p) => p.name)).toEqual(["Home", "Work", "Office"])
  })

  it("gives up after three refused saves instead of looping", async () => {
    mockGetPlaces.mockResolvedValue(stored(HOME))
    mockSavePlaces.mockResolvedValue(false)

    await expect(changePlaces((list) => withPlace(list, WORK))).rejects.toThrow("kept changing")
    expect(mockSavePlaces).toHaveBeenCalledTimes(3)
  })

  it("never writes over a list it can't read", async () => {
    mockGetPlaces.mockResolvedValue("{")

    await expect(changePlaces((list) => withPlace(list, HOME))).rejects.toBeInstanceOf(UnreadablePlaces)
    expect(mockSavePlaces).not.toHaveBeenCalled()
  })
})
