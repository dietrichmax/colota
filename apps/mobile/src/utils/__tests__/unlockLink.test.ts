import { readUnlockLink } from "../unlockLink"

const ID = "3b9f6c1e-7a24-4d58-9c0b-5e1f2a6d8c47"
const KEY = "DvgmM18V0Yg2X7lSI5lIGIhmaXJTCxU_KjIdm8ChoIc"

describe("readUnlockLink", () => {
  it("reads the request and the key hash the browser's QR code carries", () => {
    expect(readUnlockLink(ID, KEY)).toEqual({ id: ID, key: KEY })
  })

  // The ID goes into a request path and the hash is checked against the key the server hands over.
  it.each([
    ["an ID that would change the path", "../device", KEY],
    ["a missing ID", undefined, KEY],
    ["a key hash of another length", ID, KEY.slice(1)],
    ["a key hash in plain base64", ID, KEY.replace("_", "/")],
    ["a repeated parameter", ID, [KEY, KEY]]
  ])("refuses %s", (_, id, key) => {
    expect(readUnlockLink(id, key)).toBeNull()
  })
})
