import { parsePairingLink, readPairing } from "../pairingLink"

const server = "https://colota.example.org"
const link = `colota://pair?server=${encodeURIComponent(server)}&code=AbC_12-x`

describe("parsePairingLink", () => {
  it("reads the server, the code and the host the user confirms", () => {
    expect(parsePairingLink(`  ${link}\n`)).toEqual({ server, code: "AbC_12-x", host: "colota.example.org" })
  })

  it("keeps a port and a path, which the server's address may have behind a proxy", () => {
    const behindProxy = "https://192.168.1.10:8443/colota"
    expect(parsePairingLink(`colota://pair?code=c&server=${encodeURIComponent(behindProxy)}`)).toEqual({
      server: behindProxy,
      code: "c",
      host: "192.168.1.10:8443"
    })
  })

  // Someone else writes the link, so anything that could make two parsers disagree on the host is refused.
  it.each([
    ["another scheme", `https://pair?server=${encodeURIComponent(server)}&code=c`],
    ["the setup link", `colota://setup?server=${encodeURIComponent(server)}&code=c`],
    ["no code", `colota://pair?server=${encodeURIComponent(server)}`],
    ["a code the server never makes", `colota://pair?server=${encodeURIComponent(server)}&code=a%20b`],
    ["userinfo in the host", `colota://pair?server=${encodeURIComponent("https://me@evil.example")}&code=c`],
    ["a query on the address", `colota://pair?server=${encodeURIComponent(`${server}?x=1`)}&code=c`],
    ["a scheme other than http", `colota://pair?server=${encodeURIComponent("ftp://colota.example.org")}&code=c`],
    ["a lookalike host", `colota://pair?server=${encodeURIComponent("https://\u0441olota.example.org")}&code=c`],
    ["an invisible character", `colota://pair?server=${encodeURIComponent("https://colota.example.org\u202e")}&code=c`],
    ["a second server", `${link}&server=${encodeURIComponent("https://evil.example")}`],
    ["broken escaping", `colota://pair?server=%E0%A4%A&code=c`]
  ])("refuses %s", (_, text) => {
    expect(parsePairingLink(text)).toBeNull()
  })
})

describe("readPairing", () => {
  it("takes the parameters a tapped link brings and refuses missing ones", () => {
    expect(readPairing(server, "c")).toEqual({ server, code: "c", host: "colota.example.org" })
    expect(readPairing(undefined, "c")).toBeNull()
    expect(readPairing(server, ["c", "d"])).toBeNull()
  })
})
